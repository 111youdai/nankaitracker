import { getBranchServiceByNumber } from "./branch-placement.mjs?v=20261213a";

export const BRANCH_DEFINITIONS = Object.freeze([
    { label: "高師浜線", junctionId: 14, stationIds: [62, 63] },
    { label: "空港線", junctionId: 28, stationIds: [76, 77] },
    { label: "多奈川線", junctionId: 37, stationIds: [83, 82, 81] },
    { label: "加太線", junctionId: 40, stationIds: [88, 89, 90, 91, 92, 93, 94] },
    { label: "汐見橋線", junctionId: 142, stationIds: [141, 140, 139, 138, 137] }
]);

export const BRANCH_VISIBLE_STATION_IDS = Object.freeze([
    61, 62, 63,
    75, 76, 77,
    81, 82, 83, 84,
    87, 88, 89, 90, 91, 92, 93, 94,
    137, 138, 139, 140, 141, 142
]);

// 公式APIでは汐見橋線を高野線（2）ではなく独立系統（8）で配信する。
// 高野線を支線画面へ含めると駅IDの衝突で別路線列車が混入するため、
// 南海支線（1）と汐見橋線（8）だけを対象にする。
export const BRANCH_LINE_IDS = Object.freeze([1, 8]);

export function getModeForTrain(train) {
    const stationIds = [train?.station_id, train?.next_station_id]
        .filter(value => value != null)
        .map(Number);
    const lineId = Number(train?.line_id);
    const branchService = getBranchServiceByNumber(lineId, train?.train_number);
    const branchStationIds = {
        takashinohama: [61, 62, 63],
        airport: [75, 76, 77],
        tanagawa: [81, 82, 83, 84],
        kada: [87, 88, 89, 90, 91, 92, 93, 94],
        shiomibashi: [137, 138, 139, 140, 141, 142]
    }[branchService] || [];

    if (
        stationIds.some(id => branchStationIds.includes(id))
    ) {
        return "branches";
    }

    if (lineId === 1) {
        return "nankai";
    }

    return stationIds.some(id => id >= 151 && id <= 156)
        ? "semboku"
        : "koya";
}
