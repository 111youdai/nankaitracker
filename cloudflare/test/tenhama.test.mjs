import test from "node:test";
import assert from "node:assert/strict";

import {
    TENHAMA_STATIONS,
    TENHAMA_TRIPS,
    TENHAMA_VEHICLES,
    TENHAMA_SPECIAL_BY_DATE,
    getActiveTenhamaTrains,
    getTenhamaFleetGroups,
    getTenhamaVehicleIcon
} from "../../tenhama.mjs";

test("天竜浜名湖線の39駅と81列車を収録している", () => {
    assert.equal(TENHAMA_STATIONS.length, 39);
    assert.equal(Object.keys(TENHAMA_TRIPS).length, 81);
    assert.equal(TENHAMA_STATIONS[0].name_ja, "掛川");
    assert.equal(TENHAMA_STATIONS.at(-1).name_ja, "新所原");
});

function dateAtJstMinute(dateKey, totalMinutes) {
    const hour = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
    const minute = String(totalMinutes % 60).padStart(2, "0");
    return new Date(`${dateKey}T${hour}:${minute}:00+09:00`);
}

test("公式予定の最新掲載範囲から車両を照合する", () => {
    const candidate = Object.entries(TENHAMA_SPECIAL_BY_DATE)
        .sort(([left], [right]) => right.localeCompare(left))
        .flatMap(([dateKey, assignments]) => Object.entries(assignments).map(
            ([trainNumber, assignment]) => ({
                dateKey,
                trainNumber,
                assignment,
                trip: TENHAMA_TRIPS[trainNumber]
            })
        ))
        .find(item => item.trip?.s?.length && item.assignment);

    assert.ok(candidate, "公式運用表に照合可能な列車がある");
    const at = dateAtJstMinute(candidate.dateKey, candidate.trip.s[0][1]);
    const train = getActiveTenhamaTrains(at)
        .find(item => item.trainNumber === candidate.trainNumber);

    assert.ok(train);
    const expected = (Array.isArray(candidate.assignment)
        ? candidate.assignment
        : [candidate.assignment]
    ).join(" + ");
    assert.equal(train.vehicleId, expected);
    assert.notEqual(train.vehicleName, "車両未掲載");
    assert.equal(train.dateKey, candidate.dateKey);
});

test("公式運用表の全掲載値が既知の列車・車両で構成される", () => {
    const days = Object.entries(TENHAMA_SPECIAL_BY_DATE);
    assert.ok(days.length > 0, "公式運用表の日付が1日以上ある");

    for (const [dateKey, assignments] of days) {
        assert.match(dateKey, /^\d{4}-\d{2}-\d{2}$/);
        assert.ok(Object.keys(assignments).length > 0, `${dateKey}に運用がある`);

        for (const [trainNumber, assignment] of Object.entries(assignments)) {
            assert.ok(TENHAMA_TRIPS[trainNumber], `${dateKey} ${trainNumber}列車が時刻表にある`);
            const vehicleIds = Array.isArray(assignment) ? assignment : [assignment];
            assert.ok(vehicleIds.length > 0, `${dateKey} ${trainNumber}列車に車両がある`);
            for (const vehicleId of vehicleIds) {
                assert.ok(TENHAMA_VEHICLES[vehicleId], `${vehicleId}が編成表にある`);
            }
        }
    }
});

test("深夜帯は在線列車を表示しない", () => {
    const at = new Date("2026-11-02T17:00:00.000Z");
    assert.equal(getActiveTenhamaTrains(at).length, 0);
});

test("全車両に判別用の正面アイコンを生成する", () => {
    assert.match(TENHAMA_VEHICLES.TH2105, /うなぴっぴごー/);
    assert.match(TENHAMA_VEHICLES.TH2114, /かけまる号/);
    const icons = [];
    for (const vehicleId of [
        "THG101", "TH2101", "TH2102", "TH2103", "TH2104",
        "TH2105", "TH2107", "TH2108", "TH2109", "TH2110",
        "TH2111", "TH2112", "TH2113", "TH2114", "TH9200"
    ]) {
        const icon = getTenhamaVehicleIcon(vehicleId);
        assert.match(icon, /<svg/);
        assert.match(icon, /viewBox="0 0 \d+ \d+"/);
        assert.match(icon, new RegExp(vehicleId));
        icons.push(icon);
    }
    assert.equal(new Set(icons).size, 15, "15車両すべてを個別の塗装で描き分ける");
    assert.match(getTenhamaVehicleIcon("THG101"), /data-model="thg100"/);
    assert.match(getTenhamaVehicleIcon("THG101"), /viewBox="0 0 100 112"/);
    assert.match(getTenhamaVehicleIcon("THG101"), />THG101<\/text>/);
    assert.doesNotMatch(getTenhamaVehicleIcon("THG101"), /c18 8 23-3/);
    assert.match(getTenhamaVehicleIcon("TH2114"), /data-livery="kakemaru"/);
    assert.match(getTenhamaVehicleIcon("TH2114"), /かけまる/);
    assert.doesNotMatch(getTenhamaVehicleIcon("TH2114"), /data-livery="standard"/);
    assert.match(getTenhamaVehicleIcon(""), /車両未確認/);
    assert.doesNotMatch(getTenhamaVehicleIcon(""), /TH2114/);
});

test("天浜線の編成表を3形式15両で構成する", () => {
    const groups = getTenhamaFleetGroups();
    const vehicles = groups.flatMap(group => group.vehicles);

    assert.deepEqual(groups.map(group => group.label), ["TH2100形", "TH9200形", "THG100形"]);
    assert.equal(groups[0].vehicles.length, 13);
    assert.equal(vehicles.length, 15);
    assert.equal(new Set(vehicles.map(vehicle => vehicle.vehicleId)).size, 15);
    assert.ok(vehicles.some(vehicle => vehicle.vehicleId === "THG101"));
});

test("全列車の推定時刻が進行方向に単調増加する", () => {
    for (const [trainNumber, trip] of Object.entries(TENHAMA_TRIPS)) {
        const times = trip.s.map(([, minute]) => minute);
        const stationIndexes = trip.s.map(([stationIndex]) => stationIndex);

        assert.deepEqual(
            times,
            [...times].sort((a, b) => a - b),
            `${trainNumber}列車の時刻順`
        );

        assert.deepEqual(
            stationIndexes,
            [...stationIndexes].sort((a, b) =>
                trip.d === "down" ? a - b : b - a
            ),
            `${trainNumber}列車の駅順`
        );
    }
});
