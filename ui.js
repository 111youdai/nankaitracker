function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function showUpdateTime(
    trainData,
    mode = window.activeLineMode || "koya"
) {
    const updateTime =
        document.getElementById(
            "updateTime"
        );

    if (!updateTime) {
        return;
    }

    const isNankai =
        mode === "nankai" || mode === "branches";

    const date =
        isNankai
            ? (
                trainData.nankai_update_date ||
                trainData.koya_update_date ||
                ""
            )
            : (
                trainData.koya_update_date ||
                trainData.nankai_update_date ||
                ""
            );

    const time =
        isNankai
            ? (
                trainData.nankai_update_time ||
                trainData.koya_update_time ||
                ""
            )
            : (
                trainData.koya_update_time ||
                trainData.nankai_update_time ||
                ""
            );

    updateTime.textContent =
        `${date} ${time}`.trim() ||
        "更新時刻不明";
}

function getStationNumber(station) {
    if (station.name_ja === "中百舌鳥") {
        return "NK59";
    }

    if (
        Number(station.id) >= 152 &&
        Number(station.id) <= 156
    ) {
        return `NK${Number(station.id) - 64}`;
    }

    const rawNumber =
        String(
            station.eki_number ?? ""
        ).trim();

    if (!rawNumber) {
        return "";
    }

    if (rawNumber.toUpperCase().startsWith("TH")) {
        return rawNumber.toUpperCase();
    }

    return rawNumber
        .toUpperCase()
        .startsWith("NK")
            ? rawNumber
            : `NK${rawNumber}`;
}

function createStationElement(
    station,
    extraClass = ""
) {
    const stationElement =
        document.createElement("div");

    stationElement.className =
        `station-row ${extraClass}`.trim();

    stationElement.id =
        `station-${station.id}`;

    const stationNumber =
        getStationNumber(station);

    stationElement.innerHTML = `
        <div class="up-track"></div>

        <div class="station-center">
            <div class="track"></div>

            <div class="station-name">
                ${escapeHtml(station.name_ja)}
            </div>

            <div class="station-number">
                ${escapeHtml(stationNumber)}
            </div>
        </div>

        <div class="down-track"></div>
    `;

    return stationElement;
}

function createRouteSection(label, stations, subtitle = "") {
    const section = document.createElement("section");
    section.className = "route-section";

    const header = document.createElement("header");
    header.className = "route-section-header";

    const heading = document.createElement("h3");
    heading.textContent = label;
    const note = document.createElement("span");
    note.textContent = subtitle || `${stations.length}駅`;
    header.append(heading, note);
    section.append(header);

    for (const station of stations) {
        section.appendChild(createStationElement(station));
    }

    return section;
}

function showRouteStations(routeConfig) {
    const lineElement =
        document.getElementById("line");

    if (!lineElement) {
        console.error(
            "路線表示要素#lineが見つかりません"
        );
        return;
    }

    lineElement.innerHTML = "";

    if (routeConfig.mainStations.length) {
        lineElement.appendChild(createRouteSection(
            routeConfig.mainLabel || routeConfig.label,
            routeConfig.mainStations,
            "上り・下りを縦に表示"
        ));
    }

    for (
        const branch of
        routeConfig.branches
    ) {
        if (!branch.stations.length) {
            continue;
        }

        const junction = branch.stations.find(
            station => Number(station.id) === Number(branch.junctionId)
        );
        lineElement.appendChild(createRouteSection(
            branch.label || "支線",
            branch.stations,
            junction?.name_ja ? `${junction.name_ja}から分岐` : "支線"
        ));
    }
}

function getResolvedKind(train) {
    try {
        if (
            typeof window.resolveTrainKind ===
            "function"
        ) {
            return window.resolveTrainKind({
                lineId:
                    Number(train.line_id) ||
                    window.activeLineId ||
                    2,

                trainNumber:
                    train.train_number,

                trainKindId:
                    train.train_kind_id
            });
        }
    } catch (error) {
        console.warn(
            "列車種別の取得失敗",
            train.train_number,
            error
        );
    }

    return {
        trainType: "種別不明",
        section: "運転区間不明",
        kind: "",
        imageName: ""
    };
}

function getFormationInfo(train) {
    let appInfo;

    if (
        typeof window.analyzeTrainFormation ===
        "function"
    ) {
        appInfo = window
            .analyzeTrainFormation(train);
    } else {
        const totalCars =
            Number(train.train_length_id) ||
            null;

        appInfo = {
            rawTotalCars: totalCars,
            totalCars,
            totalCarsReliable: Boolean(totalCars),
            formationReliable: false,
            formationText: "",
            carNumbers: [],
            carCounts: [],
            carCountTotal: 0,
            sembokuService: false,
            limitedExpress: false,
            problems: [
                "編成情報の検証機能を読み込めませんでした"
            ]
        };
    }

    if (
        appInfo.formationReliable &&
        appInfo.formationText
    ) {
        return {
            ...appInfo,
            formationSource: "app",
            formationSourceLabel: "南海アプリ確認"
        };
    }

    const trainKey = String(train.train_number ?? "")
        .normalize("NFKC")
        .trim()
        .replace(/^回\s*/, "")
        .replace(/^0+(?=\d)/, "")
        .toUpperCase();
    const groupKey =
        Number(train.line_id) === 1
            ? "nankai"
            : "koya";
    const hubInfo =
        window.hubFormationMap?.get?.(`${groupKey}:${trainKey}`) ||
        window.hubFormationMap?.[`${groupKey}:${trainKey}`];

    if (hubInfo?.formation) {
        return {
            ...appInfo,
            formationReliable: true,
            formationText: String(hubInfo.formation),
            formationSource: "hub",
            formationSourceLabel: "運用Hub確認",
            hubOperationNumber:
                hubInfo.operationNumber || "",
            appProblems: appInfo.problems || [],
            problems: []
        };
    }

    return {
        ...appInfo,
        formationSource: "none",
        formationSourceLabel: "編成未確認"
    };
}

window.resolveTrainFormation = getFormationInfo;

const KNOWN_IRREGULAR_TRAINS = Object.freeze({
    "8376": "千代田出場試運転（上り）",
    "8679": "千代田出場試運転（下り）",
    "9185": "臨時回送",
    "8680": "臨時回送スジ",
    "8721": "泉北ライナー代走関連回送",
    "8722": "泉北ライナー代走関連・千代田回送",
    "8673": "千代田入場回送",
    "8070": "千代田入場回送"
});

function normalizeTrainKey(value) {
    return String(value ?? "")
        .normalize("NFKC")
        .trim()
        .replace(/^回\s*/, "")
        .replace(/^0+(?=\d)/, "")
        .toUpperCase();
}

function getIrregularInfo(train) {
    const trainKey = normalizeTrainKey(train.train_number);
    const groupKey = Number(train.line_id) === 1 ? "nankai" : "koya";
    const detected =
        window.liveIrregularMap?.get?.(`${groupKey}:${trainKey}`) ||
        window.liveIrregularMap?.[`${groupKey}:${trainKey}`];

    if (detected) return detected;

    const knownLabel = KNOWN_IRREGULAR_TRAINS[trainKey];
    return knownLabel
        ? { label: knownLabel, known: true }
        : null;
}

function normalizePlacementStationId(
    stationId,
    aliases
) {
    const rawId =
        String(stationId);

    return String(
        aliases?.[rawId] ??
        aliases?.[Number(rawId)] ??
        rawId
    );
}

function canRenderAtRawStation(
    train,
    rawStationId,
    mode
) {
    const stationId =
        Number(rawStationId);

    const hasSembokuPosition = [
        train?.station_id,
        train?.next_station_id
    ].some(value => {
        const id = Number(value);
        return id >= 151 && id <= 156;
    });

    const sembokuService =
        typeof window.isSembokuService ===
            "function" &&
        window.isSembokuService(train);

    const kindInfo = getResolvedKind(train);
    const airportService =
        Number(train?.line_id) === 1 &&
        /関西空港|空港急行|ラピート/.test(
            `${kindInfo?.trainType || ""} ${kindInfo?.section || ""}`
        );

    if (
        mode === "branches" &&
        typeof window.canPlaceOnBranch === "function"
    ) {
        const allowed = window.canPlaceOnBranch(train, stationId);

        if (!allowed) {
            console.warn(
                "別路線列車の支線への誤配置を抑止",
                train.train_number,
                train.line_id,
                stationId
            );
        }

        return allowed;
    }

    // 空港系統の列車に和歌山市側の異常な駅IDが混ざることがある。
    // 泉佐野以南の南海本線には置かず、正しい空港線位置がある場合だけ
    // 支線画面（りんくうタウン・関西空港）へ表示する。
    if (
        mode === "nankai" &&
        airportService &&
        stationId >= 29 &&
        stationId <= 42
    ) {
        console.warn(
            "空港線列車の和歌山市側への誤配置を抑止",
            train.train_number,
            stationId
        );
        return false;
    }

    // 泉北線内の列車に高野線側の異常な次駅IDが混ざることがある。
    // その場合は次駅IDを信じて沢ノ町などへ置かず、泉北線表示だけに残す。
    if (
        mode === "koya" &&
        sembokuService &&
        hasSembokuPosition
    ) {
        console.warn(
            "泉北線内列車の高野線誤配置を抑止",
            train.train_number,
            train.station_id,
            train.next_station_id
        );
        return false;
    }

    if (
        (mode === "koya" || mode === "semboku") &&
        stationId >= 151 &&
        stationId <= 156 &&
        typeof window.canPlaceOnSemboku ===
            "function"
    ) {
        const allowed =
            window.canPlaceOnSemboku(train);

        if (!allowed) {
            console.warn(
                "泉北線への誤配置を抑止",
                train.train_number,
                stationId
            );
        }

        return allowed;
    }

    return true;
}

function showTrains(
    trainData,
    stationIds,
    options = {}
) {
    const visibleStationIds =
        new Set(
            stationIds.map(id =>
                String(id)
            )
        );

    const expectedLineId =
        Number(options.lineId) ||
        window.activeLineId ||
        2;

    const expectedLineIds = new Set(
        (options.lineIds || [expectedLineId])
            .map(Number)
    );

    const mode =
        options.mode ||
        window.activeLineMode ||
        "koya";

    const aliases =
        options.placementAliases || {};

    let renderedCount = 0;

    for (const train of trainData.trains || []) {
        if (
            !expectedLineIds.has(
                Number(train.line_id)
            )
        ) {
            continue;
        }

        const currentStationId =
            String(train.station_id);

        const nextStationId =
            train.next_station_id == null
                ? null
                : String(
                    train.next_station_id
                );

        const currentIsVisible =
            visibleStationIds.has(
                currentStationId
            );

        const nextIsVisible =
            nextStationId !== null &&
            visibleStationIds.has(
                nextStationId
            );

        if (
            !currentIsVisible &&
            !nextIsVisible
        ) {
            continue;
        }

        let rawPlacementStationId =
            currentIsVisible
                ? currentStationId
                : nextStationId;

        if (
            !canRenderAtRawStation(
                train,
                rawPlacementStationId,
                mode
            )
        ) {
            continue;
        }

        const placementStationId =
            normalizePlacementStationId(
                rawPlacementStationId,
                aliases
            );

        const stationElement =
            document.getElementById(
                `station-${placementStationId}`
            );

        if (!stationElement) {
            console.warn(
                "列車を置く駅が見つかりません",
                train.train_number,
                rawPlacementStationId,
                placementStationId
            );
            continue;
        }

        const target =
            train.direction === "up"
                ? stationElement
                    .querySelector(
                        ".up-track"
                    )
                : stationElement
                    .querySelector(
                        ".down-track"
                    );

        if (!target) {
            continue;
        }

        const trainElement =
            document.createElement("div");

        trainElement.className =
            "train";

        const irregularInfo =
            getIrregularInfo(train);

        if (irregularInfo) {
            trainElement.classList.add("irregular");
            trainElement.dataset.irregularLabel =
                irregularInfo.label || "定期外候補";
        }

        trainElement.onclick = () => {
            openDetail(train);
        };

        const kindInfo =
            getResolvedKind(train);

        const formationInfo =
            getFormationInfo(train);

        trainElement.dataset.trainNumber =
            String(train.train_number || "");
        trainElement.dataset.formation =
            String(formationInfo.formationText || "");
        trainElement.tabIndex = 0;
        trainElement.setAttribute("role", "button");
        trainElement.setAttribute(
            "aria-label",
            `${train.train_number}列車の詳細を開く`
        );
        trainElement.onkeydown = event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openDetail(train);
            }
        };

        const carsText =
            formationInfo.totalCars
                ? `${formationInfo.totalCars}両`
                : "両数不明";

        const formationText =
            formationInfo.formationReliable
                ? String(formationInfo.formationText)
                    .replace(/\s*\(\d+両\)/g, "")
                : "編成未確認";

        const formationSource =
            formationInfo.formationSource === "hub"
                ? `<div class="train-formation-source">Hub確認</div>`
                : "";

        const irregularBadge = irregularInfo
            ? `<div class="train-irregular-badge">定期外</div>`
            : "";

        const destinationName =
            getLiveDestinationName(train);

        trainElement.innerHTML = `
            ${irregularBadge}
            ${getDelayMinutes(train) > 0 ? `<div class="train-delay${getDelayMinutes(train) >= 10 ? ' severe' : ''}">${escapeHtml(getDelayMinutes(train))}分遅れ</div>` : ''}

            <div class="train-kind">
                ${escapeHtml(kindInfo.trainType)}
            </div>

            ${destinationName ? `
                <div class="train-destination">
                    ${escapeHtml(destinationName)}行き
                </div>
            ` : ""}

            <div class="train-number">
                ${escapeHtml(train.train_number)}
            </div>

            <div class="train-cars">
                ${escapeHtml(carsText)}
            </div>

            <div class="train-formation${formationInfo.formationSource === "hub" ? " hub" : ""}">
                ${escapeHtml(formationText)}
            </div>

            ${formationSource}
        `;

        if (
            formationInfo.problems.length > 0
        ) {
            trainElement.dataset
                .formationWarning =
                    formationInfo.problems
                        .join(" / ");

            trainElement.title =
                formationInfo.problems
                    .join("\n");
        }

        target.appendChild(
            trainElement
        );
        renderedCount += 1;
    }

    const countElement = document.getElementById("visibleTrainCount");
    if (countElement) {
        countElement.textContent = `${renderedCount}列車を表示中`;
    }
}

function getPositionText(train) {
    const lineId = Number(train.line_id);
    const currentId = Number(train.station_id);
    const current =
        window.stationMap?.[
            train.station_id
        ] || "位置不明";

    // Koya's running marker can refer to an unrelated main-line station ID.
    if (Number(train.line_id) === 2 && Number(train.station_id) >= 95 &&
        Number(train.station_id) <= 136 && train.next_station_id != null &&
        !(Number(train.next_station_id) >= 95 && Number(train.next_station_id) <= 136 &&
          Math.abs(Number(train.next_station_id) - Number(train.station_id)) === 1)) {
        return `${current}付近（走行中）`;
    }

    let nextStationId = train.next_station_id;

    // 汐見橋線では本線側と衝突する次駅IDが返ることがある。
    // 現在駅が汐見橋線内なら、隣接しないIDを使わず運転方向から補う。
    if (
        lineId === 8 &&
        currentId >= 137 &&
        currentId <= 142 &&
        nextStationId != null
    ) {
        const rawNextId = Number(nextStationId);
        if (
            rawNextId < 137 ||
            rawNextId > 142 ||
            Math.abs(rawNextId - currentId) !== 1
        ) {
            const inferredNextId =
                currentId + (train.direction === "down" ? 1 : -1);
            nextStationId = inferredNextId >= 137 && inferredNextId <= 142
                ? inferredNextId
                : null;
        }
    }

    const next =
        nextStationId == null
            ? null
            : (
                window.stationMap?.[
                    nextStationId
                ] || "次駅不明"
            );

    return next
        ? `${current} → ${next}`
        : `${current} 停車中`;
}

function getDelayMinutes(train) {
    const value = Number(
        train.delay_minutes ??
        train.delay_min ??
        train.delay ??
        0
    );
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function getLiveDestinationName(train) {
    if (
        typeof window.getTrainDestinationName !==
        "function"
    ) {
        return "";
    }

    return window.getTrainDestinationName(
        train?.line_id,
        train?.destination_station_id
    );
}

function normalizeDestinationName(value) {
    return String(value || "")
        .trim()
        .replace(/駅$/u, "")
        .replaceAll("難波", "なんば")
        .replaceAll("住ノ江", "住之江")
        .replaceAll("信号所", "信号場")
        .replace(/[\s　・]/gu, "");
}

function getDestinationState(train, detail = null) {
    const live = getLiveDestinationName(train);
    const scheduled = String(
        detail?.arrival_station_name || ""
    ).trim();

    return {
        live,
        scheduled,
        changed: Boolean(
            live &&
            scheduled &&
            normalizeDestinationName(live) !==
                normalizeDestinationName(scheduled)
        )
    };
}

function getDoorText(train) {
    const doorCounts =
        Array.isArray(train.door_counts)
            ? train.door_counts
                .map(value => Number(value))
                .filter(value =>
                    Number.isFinite(value) &&
                    value > 0
                )
            : [];

    if (doorCounts.length > 0) {
        return doorCounts.join(" + ");
    }

    const doorCount =
        Number(train.door_count);

    return (
        Number.isFinite(doorCount) &&
        doorCount > 0
    )
        ? String(doorCount)
        : "不明";
}

function getFormationDetailHtml(
    formationInfo
) {
    const totalCarsText =
        formationInfo.totalCars
            ? `${formationInfo.totalCars}両`
            : "不明";

    if (
        formationInfo.formationReliable
    ) {
        const sourceNote =
            formationInfo.formationSource === "hub"
                ? `<p class="formation-source-note">南海アプリで編成を確認できなかったため、運用Hubの当日投稿から補完しています。</p>`
                : "";

        return `
            <p><b>編成番号</b></p>
            <p>
                ${escapeHtml(
                    formationInfo.formationText
                )}
            </p>

            ${sourceNote}

            <p><b>両数</b></p>
            <p>${escapeHtml(totalCarsText)}</p>
        `;
    }

    const problemText =
        formationInfo.problems.length > 0
            ? formationInfo.problems
                .join("／")
            : "編成情報が不完全です";

    return `
        <p><b>編成番号</b></p>
        <p>API情報不一致のため非表示</p>

        <p><b>両数</b></p>
        <p>${escapeHtml(totalCarsText)}</p>

        <div class="detail-warning">
            編成情報を検証したところ、
            ${escapeHtml(problemText)}
        </div>
    `;
}

function createStationTable(detail) {
    if (
        !Array.isArray(
            detail?.station_infos
        ) ||
        detail.station_infos.length === 0
    ) {
        return "";
    }

    const stationRows =
        detail.station_infos
            .map(station => `
                <tr>
                    <td>
                        ${escapeHtml(
                            station.station_name ?? "-"
                        )}
                    </td>
                    <td>
                        ${escapeHtml(
                            station.arrival_time ?? "-"
                        )}
                    </td>
                    <td>
                        ${escapeHtml(
                            station.departure_time ?? "-"
                        )}
                    </td>
                </tr>
            `)
            .join("");

    return `
        <h3>停車駅・時刻</h3>

        <table>
            <tr>
                <th>駅名</th>
                <th>着</th>
                <th>発</th>
            </tr>
            ${stationRows}
        </table>
    `;
}

function getRouteName(
    train,
    formationInfo
) {
    if (Number(train.line_id) === 1) {
        return "南海線系統";
    }

    if (Number(train.line_id) === 8) {
        return "汐見橋線系統";
    }

    return formationInfo.sembokuService
        ? "泉北線系統"
        : "高野線系統";
}

function renderTrainDetail({
    content,
    train,
    kindInfo,
    formationInfo,
    detail = null,
    warningText = ""
}) {
    const trainType =
        detail?.train_kind_name ||
        kindInfo.trainType;

    const departure =
        detail?.departure_station_name;

    const arrival =
        detail?.arrival_station_name;

    const destinationState =
        getDestinationState(train, detail);

    const currentArrival =
        destinationState.live || arrival;

    const section =
        departure && currentArrival
            ? `${departure} → ${currentArrival}`
            : kindInfo.section;

    const positionText =
        getPositionText(train);

    const delay =
        getDelayMinutes(train);

    const direction =
        train.direction === "up"
            ? "上り"
            : "下り";

    const routeName =
        getRouteName(
            train,
            formationInfo
        );

    const irregularInfo =
        getIrregularInfo(train);

    const irregularHtml = irregularInfo
        ? `
            <div class="detail-irregular">
                <strong>定期外列番として検出</strong>
                <span>${escapeHtml(irregularInfo.label || "通常ダイヤにない列番として記録中")}</span>
            </div>
        `
        : "";

    const warningHtml =
        warningText
            ? `
                <div class="detail-warning">
                    ${escapeHtml(warningText)}
                </div>
            `
            : "";

    const destinationHtml =
        destinationState.live
            ? `
                <div class="detail-destination${destinationState.changed ? " changed" : ""}">
                    <strong>${destinationState.changed ? "行先変更" : "現在の行先"}</strong>
                    <span>${escapeHtml(destinationState.live)}行き</span>
                    ${destinationState.changed ? `
                        <small>通常は${escapeHtml(destinationState.scheduled)}行き</small>
                    ` : ""}
                </div>
            `
            : "";

    const stationTable =
        createStationTable(detail);

    content.innerHTML = `
        <h2>
            🚃 ${escapeHtml(train.train_number)}列車
        </h2>

        ${irregularHtml}

        ${destinationHtml}

        ${warningHtml}

        <hr>

        <p><b>種別</b></p>
        <p>${escapeHtml(trainType)}</p>

        <p><b>系統判定</b></p>
        <p>${escapeHtml(routeName)}</p>

        <p><b>${destinationState.changed ? "現在の運転区間" : "運転区間"}</b></p>
        <p>${escapeHtml(section)}</p>

        ${getFormationDetailHtml(
            formationInfo
        )}

        <p><b>扉数</b></p>
        <p>${escapeHtml(getDoorText(train))}</p>

        <p><b>遅延</b></p>
        <p>${escapeHtml(delay)}分</p>

        <p><b>方向</b></p>
        <p>${escapeHtml(direction)}</p>

        <p><b>現在位置</b></p>
        <p>${escapeHtml(positionText)}</p>

        <hr>

        ${
            stationTable ||
            `
                <p class="detail-error">
                    この列車は停車駅・時刻を取得できません。
                </p>
            `
        }
    `;
}

async function openDetail(train, options = {}) {
    const panel =
        document.getElementById(
            "detailPanel"
        );

    const content =
        document.getElementById(
            "detailContent"
        );

    if (!panel || !content) {
        return;
    }

    const closeButton =
        document.getElementById(
            "closeButton"
        );

    const closeDetail = () => {
        panel.classList.remove("open");
        document.body.classList.remove("detail-open");
        window.activeTrainDetailNumber = null;
    };

    if (closeButton) closeButton.onclick = closeDetail;

    const kindInfo =
        getResolvedKind(train);

    const formationInfo =
        getFormationInfo(train);

    panel.classList.add("open");
    document.body.classList.add("detail-open");
    window.activeTrainDetailNumber =
        String(train.train_number || "");

    if (!options.background) {
        content.innerHTML = `
            <h2>
                🚃 ${escapeHtml(train.train_number)}列車
            </h2>
            <p>列車情報を取得中...</p>
        `;
    }

    try {
        const detail =
            await getTrainDetail(
                train.train_number,
                Number(train.line_id) ||
                window.activeLineId ||
                2
            );

        renderTrainDetail({
            content,
            train,
            kindInfo,
            formationInfo,
            detail
        });

    } catch (error) {
        console.warn(
            `${train.train_number}列車の詳細取得失敗:`,
            error
        );

        renderTrainDetail({
            content,
            train,
            kindInfo,
            formationInfo,
            warningText:
                "詳細APIから情報を取得できなかったため、列車位置データから表示しています。"
        });
    }
}

window.openTrainDetail = openDetail;
window.closeTrainDetail = () => {
    document.getElementById("detailPanel")?.classList.remove("open");
    document.body.classList.remove("detail-open");
    window.activeTrainDetailNumber = null;
};
