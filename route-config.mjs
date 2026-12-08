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

export const BRANCH_LINE_IDS = Object.freeze([1, 2]);

export function getModeForTrain(train) {
    const stationIds = [train?.station_id, train?.next_station_id]
        .filter(value => value != null)
        .map(Number);
    const lineId = Number(train?.line_id);

    if (
        stationIds.some(id => id >= 137 && id <= 142)
    ) {
        return "branches";
    }

    if (lineId === 1) {
        const branchIds = new Set(BRANCH_VISIBLE_STATION_IDS.filter(id => id < 95));
        return stationIds.some(id => branchIds.has(id))
            ? "branches"
            : "nankai";
    }

    return stationIds.some(id => id >= 151 && id <= 156)
        ? "semboku"
        : "koya";
}
