const BRANCH_PREFIXES = Object.freeze({
    1: Object.freeze({
        takashinohama: new Set(["52", "53", "82"]),
        airport: new Set(["01", "02", "07", "21", "22", "70", "71", "72", "91", "92", "93"]),
        tanagawa: new Set(["54", "55", "96"]),
        kada: new Set(["56", "57", "97"])
    }),
    8: Object.freeze({
        shiomibashi: new Set(["50", "51", "90"])
    })
});

const BRANCH_SERVICE_PATTERNS = Object.freeze([
    ["takashinohama", /羽衣.*高師浜|高師浜.*羽衣/],
    ["airport", /関西空港|空港急行|ラピート/],
    ["tanagawa", /みさき公園.*多奈川|多奈川.*みさき公園/],
    ["kada", /和歌山市.*加太|加太.*和歌山市/],
    ["shiomibashi", /汐見橋.*岸里玉出|岸里玉出.*汐見橋/]
]);

const BRANCH_STATION_RANGES = Object.freeze([
    ["takashinohama", 61, 63],
    ["airport", 75, 77],
    ["tanagawa", 81, 84],
    ["kada", 87, 94],
    ["shiomibashi", 137, 142]
]);

function trainNumberPrefix(value) {
    const number = String(value ?? "").trim();
    return number.length >= 4
        ? number.substring(0, 2)
        : number.padStart(2, "0").substring(0, 2);
}

// 汐見橋線は在線APIでは独立系統ID 8だが、列番体系は高野線側（2）の
// 50・51列番として定義されているため、種別・区間参照時だけ2へ寄せる。
export function trainKindLineId(lineId) {
    return Number(lineId) === 8 ? 2 : Number(lineId);
}

export function getBranchServiceByNumber(lineId, trainNumber) {
    const prefix = trainNumberPrefix(trainNumber);
    const services = BRANCH_PREFIXES[Number(lineId)] || {};
    return Object.entries(services).find(([, prefixes]) => prefixes.has(prefix))?.[0] || "";
}

export function branchServiceFromText(text) {
    const matches = BRANCH_SERVICE_PATTERNS
        .filter(([, pattern]) => pattern.test(String(text ?? "")))
        .map(([service]) => service);
    return matches.length === 1 ? matches[0] : "";
}

export function branchServiceForStationId(stationId) {
    const id = Number(stationId);
    return BRANCH_STATION_RANGES.find(
        ([, first, last]) => id >= first && id <= last
    )?.[0] || "";
}

export function canPlaceOnBranchByNumber(train, stationId) {
    return Boolean(
        branchServiceForStationId(stationId) &&
        getBranchServiceByNumber(train?.line_id, train?.train_number) ===
            branchServiceForStationId(stationId)
    );
}
