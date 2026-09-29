// ==UserScript==
// @name         托恩帮派犯罪简化显示 - SH专供
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  优化 Torn 派系犯罪卡片的显示效果，替换为简洁单行信息，并新增排序与Join按钮屏蔽功能
// @author       htys Ziyee(Deepseek|Minimax)
// @match        https://www.torn.com/factions.php?step=your*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// ==/UserScript==

(function () {
  "use strict";

  // ==================== 用户配置 ====================
  const MANAGER_MODE_ENABLED = false; // 管理员模式（true = 显示上传按钮，false = 只读）
  const isDebugMode = false;          // 调试模式（开启后显示更多日志）
  const isShowOverlay = true;         // 是否启用简化覆盖层
  const isUseLevelColor = false;      // 是否使用等级原本颜色（false 则使用自定义固定色）

  // 自定义颜色（isUseLevelColor = false 时生效）
  const COLOR_CRIME_NAME_BG = "#777777";
  const COLOR_CRIME_NAME_TEXT = "#ffffff";

  // 颜色常量
  const COLORS = {
    CPR: {
      green: "rgba(98, 163, 98, 1)",
      yellow: "rgba(240, 140, 0, 1)",
      red: "rgba(201, 42, 42, 1)",
      default: "rgba(0,0,0,0.75)",
    },
    IDLE: {
      good: "rgba(98, 163, 98, 1)",
      warning: "rgba(240, 140, 0, 1)",
      bad: "rgba(201, 42, 42, 1)",
    },
    SPECIAL: "rgba(201, 42, 42, 1)",
    JOIN_BOX: {
      green: "#62a362",
      warning: "#ff8c00",
      red: "#ff0000",
    },
  };

  const formatTime = (num) => String(num).padStart(2, "0");

  // ==================== JSON 数据源配置 ====================
  // TODO: 将下面的 URL 替换为 SH 帮派实际托管的 JSON 文件地址
  // JSON 文件结构如下：
  // {
  //   "INFLUENCE":          { "OC名称": { "岗位名": 权重数值 } },
  //   "CPRRange":           { "OC名称": { "岗位名": { "greenRange": [min,max], "yellowRange": [min,max] } } },
  //   "OC_NOT_DO":          ["黑名单OC1", "黑名单OC2"],
  //   "RESTRICTION_OC_LIST":["动态限制OC1"],
  //   "MANAGER_CARE":       ["管理员关注OC1"]
  // }
  const JSON_CONFIG = {
    url: "https://raw.giteeusercontent.com/xiao_ming007/torn-oc-dafuofan/raw/master/sh-oc-config.example.json",
    cacheHours: 1,                // 缓存时间（小时）
  };

  // GM 存储 Key（加 _SH 后缀，与其他帮派脚本隔离，不会互相污染）
  const GM_STORAGE_KEYS = {
    INFLUENCE:          "json_INFLUENCE_SH",
    CPRRange:           "json_CPRRange_SH",
    OC_NOT_DO:          "json_OC_NOT_DO_SH",
    RESTRICTION_OC_LIST:"json_RESTRICTION_OC_LIST_SH",
    MANAGER_CARE:       "json_MANAGER_CARE_SH",
    LAST_UPDATE:        "json_LAST_UPDATE_SH",
    DYNAMIC_RESTRICTION:"json_DYNAMIC_RESTRICTION_SH",
  };

  // ==================== 运行时数据变量 ====================
  let OC_NOT_DO = new Set([]);
  let RESTRICTION_OC_LIST = new Set([]);
  let MANAGER_CARE = new Set([]);
  let INFLUENCE = {};
  let CPRRange = {};

  let isDynamicRestrictionEnabled = GM_getValue(GM_STORAGE_KEYS.DYNAMIC_RESTRICTION, false);

  // ==================== 兜底默认数据（JSON 拉取失败时使用） ====================
  // TODO: 可在此填入 SH 帮派的兜底默认数据，网络异常时使用（留空则功能降级）
  const DEFAULT_OC_NOT_DO = [];
  const DEFAULT_MANAGER_CARE = [];
  const DEFAULT_INFLUENCE = {};
  const DEFAULT_CPRRange = {};

  // ==================== 状态显示 ====================

  let msgContainer = null;
  let syncCooldown = false;

  function getStatusContainerParent() {
    const linksWrap = document.querySelector(".links-top-wrap");
    if (linksWrap) return linksWrap;
    const linksList = document.querySelector("#top-page-links-list");
    if (linksList) return linksList;
    const h4 = document.querySelector("#skip-to-content");
    if (h4) {
      const contentTitle = h4.closest(".content-title");
      if (contentTitle) return contentTitle;
    }
    return document.body;
  }

  function createStatusContainer() {
    const existingContainer = document.getElementById("feishu-sync-status");
    if (existingContainer) {
      msgContainer = existingContainer;
      return msgContainer;
    }
    if (msgContainer) return msgContainer;

    msgContainer = document.createElement("div");
    msgContainer.id = "feishu-sync-status";
    Object.assign(msgContainer.style, {
      display: "inline-flex",
      alignItems: "center",
      padding: "3px 8px",
      marginLeft: "60px",
      borderRadius: "4px",
      fontSize: "12px",
      color: "#fff",
      fontFamily: "inherit",
      cursor: "pointer",
      flexShrink: "0",
    });

    if (!document.getElementById("feishu-sync-style")) {
      const style = document.createElement("style");
      style.id = "feishu-sync-style";
      style.textContent = `
        #feishu-sync-status { max-width: 100px; flex-shrink: 0; overflow: hidden; justify-content: center; }
        #feishu-sync-status .feishu-status-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex-shrink: 0; }
        #feishu-sync-status .feishu-status-time { font-size: 10px; opacity: 0.8; margin-left: 4px; white-space: nowrap; flex-shrink: 0; }
      `;
      document.head.appendChild(style);
    }

    const parent = getStatusContainerParent();
    const linksList = parent.querySelector("#top-page-links-list");
    if (linksList) {
      parent.insertBefore(msgContainer, linksList.nextSibling);
    } else {
      parent.insertBefore(msgContainer, parent.firstChild);
    }
    return msgContainer;
  }

  function showLoadingMessage() {
    const container = createStatusContainer();
    container.style.background = "#4682b4";
    container.innerHTML = `<span class="feishu-status-text">加载中...</span>`;
    container.style.cursor = "default";
    container.onclick = null;
    container.style.display = "flex";
  }

  function showSuccessMessage(showTimestamp = false) {
    const container = createStatusContainer();
    container.style.background = "#62a362";
    let innerHTML = '<span class="feishu-status-text">已加载</span>';
    if (showTimestamp) {
      const lastUpdate = GM_getValue(GM_STORAGE_KEYS.LAST_UPDATE, null);
      const agoStr = lastUpdate ? getTimeAgo(lastUpdate) : "从未更新";
      innerHTML += `<span class="feishu-status-time">${agoStr}</span>`;
    }
    container.innerHTML = innerHTML;
    container.style.cursor = "pointer";
    container.onclick = onManualSyncClick;
    container.style.display = "flex";
  }

  function showErrorMessage(msg) {
    const container = createStatusContainer();
    container.style.background = "#c92a2a";
    container.innerHTML = `<span class="feishu-status-text">失败</span>`;
    container.style.cursor = "pointer";
    container.onclick = onManualSyncClick;
    container.style.display = "flex";
  }

  async function onManualSyncClick() {
    if (syncCooldown) return;
    syncCooldown = true;
    setTimeout(() => { syncCooldown = false; }, 500);

    removeAllMessages();
    showLoadingMessage();

    try {
      await fetchAllDataFromJSON();
      showSuccessMessage(true);
    } catch (error) {
      showErrorMessage(error.message);
    }

    loadDataFromStorage();
    applyOverlays();
  }

  function removeAllMessages() {
    const existingContainer = document.getElementById("feishu-sync-status");
    if (existingContainer) {
      msgContainer = existingContainer;
      msgContainer.style.display = "flex";
      return;
    }
    if (msgContainer) {
      msgContainer.style.display = "none";
    }
  }

  // ==================== JSON 数据拉取（替换飞书） ====================

  /**
   * 从远程 JSON URL 拉取全部数据并写入 GM 存储
   */
  function fetchAllDataFromJSON() {
    console.log("[JSON] 开始拉取配置数据...");

    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: "GET",
        url: JSON_CONFIG.url,
        responseType: "text",
        headers: {
          "Accept": "application/json",
        },
        onload: function (response) {
          if (response.status !== 200) {
            reject(new Error(`HTTP ${response.status}`));
            return;
          }
          try {
            const data = JSON.parse(response.responseText);

            // 直接使用 JSON 中的数据（无需 transform）
            const influence          = data.INFLUENCE          || {};
            const cprRange           = data.CPRRange           || {};
            const ocNotDo            = data.OC_NOT_DO          || [];
            const restrictionOcList  = data.RESTRICTION_OC_LIST|| [];
            const managerCare        = data.MANAGER_CARE       || [];

            GM_setValue(GM_STORAGE_KEYS.INFLUENCE,           influence);
            GM_setValue(GM_STORAGE_KEYS.CPRRange,            cprRange);
            GM_setValue(GM_STORAGE_KEYS.OC_NOT_DO,           ocNotDo);
            GM_setValue(GM_STORAGE_KEYS.RESTRICTION_OC_LIST, restrictionOcList);
            GM_setValue(GM_STORAGE_KEYS.MANAGER_CARE,        managerCare);
            GM_setValue(GM_STORAGE_KEYS.LAST_UPDATE,         Date.now());

            console.log(`[JSON] 数据拉取成功!`);
            console.log(`[JSON]   - OC_NOT_DO: ${ocNotDo.length} 条`);
            console.log(`[JSON]   - RESTRICTION_OC_LIST: ${restrictionOcList.length} 条`);
            console.log(`[JSON]   - MANAGER_CARE: ${managerCare.length} 条`);
            console.log(`[JSON]   - INFLUENCE: ${Object.keys(influence).length} 个OC`);
            console.log(`[JSON]   - CPRRange: ${Object.keys(cprRange).length} 个OC`);
            console.log(`[JSON]   - 更新时间: ${new Date().toLocaleString()}`);

            resolve();
          } catch (e) {
            reject(new Error("JSON 解析失败: " + e.message));
          }
        },
        onerror: function (error) {
          reject(new Error(`网络请求失败: ${error.status || "unknown"}`));
        },
        ontimeout: function () {
          reject(new Error("请求超时"));
        },
        timeout: 10000,
      });
    });
  }

  function loadDataFromStorage() {
    const ocNotDoData      = GM_getValue(GM_STORAGE_KEYS.OC_NOT_DO,           null);
    const restrictionData  = GM_getValue(GM_STORAGE_KEYS.RESTRICTION_OC_LIST, null);
    const managerCareData  = GM_getValue(GM_STORAGE_KEYS.MANAGER_CARE,        null);
    const influenceData    = GM_getValue(GM_STORAGE_KEYS.INFLUENCE,           null);
    const cprRangeData     = GM_getValue(GM_STORAGE_KEYS.CPRRange,            null);

    OC_NOT_DO          = new Set(ocNotDoData     || []);
    RESTRICTION_OC_LIST= new Set(restrictionData || []);
    MANAGER_CARE       = new Set(managerCareData || DEFAULT_MANAGER_CARE);
    INFLUENCE          = influenceData || {};
    CPRRange           = cprRangeData  || {};

    applyDefaultData();

    const lastUpdate    = GM_getValue(GM_STORAGE_KEYS.LAST_UPDATE, null);
    const lastUpdateStr = lastUpdate ? new Date(lastUpdate).toLocaleString() : "从未更新";
    const agoStr        = lastUpdate ? getTimeAgo(lastUpdate) : "";

    console.log("[JSON] 从存储加载数据:");
    console.log(`[JSON]   - OC_NOT_DO: ${OC_NOT_DO.size} 条`);
    console.log(`[JSON]   - RESTRICTION_OC_LIST: ${RESTRICTION_OC_LIST.size} 条`);
    console.log(`[JSON]   - INFLUENCE: ${Object.keys(INFLUENCE).length} 个OC`);
    console.log(`[JSON]   - CPRRange: ${Object.keys(CPRRange).length} 个OC`);
    console.log(`[JSON]   - 上次更新: ${lastUpdateStr} (${agoStr})`);
  }

  function applyDefaultData() {
    const influenceKeys = INFLUENCE ? Object.keys(INFLUENCE) : [];
    const cprRangeKeys  = CPRRange  ? Object.keys(CPRRange)  : [];

    if (OC_NOT_DO.size === 0 && influenceKeys.length === 0 && cprRangeKeys.length === 0) {
      if (isDebugMode) console.log("[数据] JSON数据为空，使用脚本内置默认数据");
      OC_NOT_DO           = new Set(DEFAULT_OC_NOT_DO);
      RESTRICTION_OC_LIST = new Set([]);
      MANAGER_CARE        = new Set(DEFAULT_MANAGER_CARE);
      INFLUENCE           = DEFAULT_INFLUENCE;
      CPRRange            = DEFAULT_CPRRange;
    }
  }

  function getTimeAgo(timestamp) {
    const diff    = Date.now() - timestamp;
    const days    = Math.floor(diff / (1000 * 60 * 60 * 24));
    const hours   = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    if (days > 0)  return `${days}天${hours}小时前`;
    if (hours > 0) return `${hours}小时前`;
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    return `${minutes}分钟前`;
  }

  function shouldRefreshData() {
    const lastUpdate = GM_getValue(GM_STORAGE_KEYS.LAST_UPDATE, null);
    const hasData    = GM_getValue(GM_STORAGE_KEYS.INFLUENCE,    null) !== null;

    if (!hasData) {
      console.log("[JSON] 存储中无数据，需要拉取");
      return true;
    }
    if (!lastUpdate) {
      console.log("[JSON] 存储中无时间戳，需要拉取");
      return true;
    }

    const cacheMs   = JSON_CONFIG.cacheHours * 60 * 60 * 1000;
    const isExpired = Date.now() - lastUpdate > cacheMs;

    if (isExpired) {
      console.log(`[JSON] 缓存已过期(超过${JSON_CONFIG.cacheHours}小时)，需要更新`);
      GM_setValue(GM_STORAGE_KEYS.INFLUENCE,           {});
      GM_setValue(GM_STORAGE_KEYS.CPRRange,            {});
      GM_setValue(GM_STORAGE_KEYS.OC_NOT_DO,           []);
      GM_setValue(GM_STORAGE_KEYS.RESTRICTION_OC_LIST, []);
      GM_setValue(GM_STORAGE_KEYS.MANAGER_CARE,        []);
      GM_setValue(GM_STORAGE_KEYS.LAST_UPDATE,         null);
      return true;
    }

    console.log(`[JSON] 缓存有效，无需更新`);
    return false;
  }

  async function initData() {
    window.__jsonSyncClick = onManualSyncClick;
    removeAllMessages();

    startWatchingForCrimesList(applyOverlays);
    watchForCustomControl();

    loadDataFromStorage();

    if (shouldRefreshData()) {
      showLoadingMessage();
      fetchAllDataFromJSON()
        .then(() => {
          showSuccessMessage(true);
          loadDataFromStorage();
          requestAnimationFrame(() => applyOverlays());
        })
        .catch((error) => {
          showErrorMessage(error.message);
        });
    } else {
      showSuccessMessage(true);
    }
  }

  // ==================== 辅助工具函数 ====================

  function findMatchingCrimeName(inputName) {
    const possibleMatches = Object.keys(INFLUENCE).filter((key) =>
      inputName.includes(key),
    );
    if (possibleMatches.length === 0) {
      if (isDebugMode) console.warn(`No matching crime found for "${inputName}"`);
      return null;
    }
    return possibleMatches.reduce((a, b) => (a.length > b.length ? a : b));
  }

  function getInfluence(crimeName, jobName) {
    const matchedCrime = findMatchingCrimeName(crimeName);
    if (!matchedCrime) return null;
    if (!INFLUENCE[matchedCrime]) {
      if (isDebugMode) console.warn(`Crime "${matchedCrime}" not found`);
      return null;
    }
    if (INFLUENCE[matchedCrime][jobName] === undefined) {
      if (isDebugMode) console.warn(`Job "${jobName}" not found in crime "${matchedCrime}"`);
      return null;
    }
    return INFLUENCE[matchedCrime][jobName];
  }

  function getCPRRange(crimeName, jobName) {
    const matchedCrime = findMatchingCrimeName(crimeName);
    if (!matchedCrime) return null;
    if (!CPRRange[matchedCrime]) {
      if (isDebugMode) console.warn(`CPR Range for crime "${matchedCrime}" not found`);
      return null;
    }
    if (CPRRange[matchedCrime][jobName] === undefined) {
      if (isDebugMode) console.warn(`CPR Range for job "${jobName}" not found in crime "${matchedCrime}"`);
      return null;
    }
    return CPRRange[matchedCrime][jobName];
  }

  function getPlayerCPR(card, jobName) {
    const jobElements = card.querySelectorAll(".wrapper___QkQL5");
    for (const element of jobElements) {
      const jobTitleEl = element.querySelector(".title___d55Wy");
      if (jobTitleEl && jobTitleEl.textContent.trim() === jobName) {
        const successChanceEl = element.querySelector(".successChance___GUnnx");
        if (successChanceEl) {
          return parseInt(successChanceEl.textContent.trim(), 10);
        }
        break;
      }
    }
    return null;
  }

  function checkCPRRangeStatus(card, crimeName, jobName) {
    const cprRanges = getCPRRange(crimeName, jobName);
    if (!cprRanges) return null;

    const playerCPR = getPlayerCPR(card, jobName);
    if (playerCPR === null) return "red";

    const [yellowMin, yellowMax] = cprRanges.yellowRange;
    if (yellowMin <= yellowMax && playerCPR >= yellowMin && playerCPR <= yellowMax) return "yellow";

    const [greenMin, greenMax] = cprRanges.greenRange;
    if (greenMin <= greenMax && playerCPR >= greenMin && playerCPR <= greenMax) return "green";

    return "red";
  }

  function getJobStatusInfo(card, crimeName, jobName) {
    const matchedCrime = findMatchingCrimeName(crimeName);

    if (matchedCrime && OC_NOT_DO.has(matchedCrime)) return "不参与";

    if (matchedCrime && RESTRICTION_OC_LIST.has(matchedCrime)) {
      const notOpening = card.querySelector(".notOpening____hcIm");
      if (notOpening) {
        const memberCount = notOpening.querySelectorAll(".member___XqWNp").length;
        if (memberCount === 0) return "不参与";
      }
    }

    let cprHint = null;
    const cprRanges = getCPRRange(crimeName, jobName);
    if (cprRanges) {
      const playerCPR = getPlayerCPR(card, jobName);
      if (playerCPR !== null) {
        const [yellowMin, yellowMax] = cprRanges.yellowRange;
        const [greenMin, greenMax]   = cprRanges.greenRange;

        if (playerCPR < yellowMin) {
          cprHint = "CPR过低";
        } else if (playerCPR > greenMax) {
          cprHint = "CPR过高";
        } else if (greenMin <= greenMax && playerCPR >= greenMin && playerCPR <= greenMax) {
          cprHint = "CPR合适";
        } else if (playerCPR >= yellowMin && playerCPR <= yellowMax) {
          cprHint = "CPR一般";
        }
      }
    }

    const idleInfo     = getIdleInfo(card, matchedCrime || crimeName);
    const isIdleTooLong= idleInfo && idleInfo.idleDays > 1;

    if (cprHint && isIdleTooLong) return `${cprHint}；空转时间过长`;
    if (cprHint)       return cprHint;
    if (isIdleTooLong) return "空转时间过长";
    return null;
  }

  function getIdleInfo(card, crimeName) {
    const recruitEl = card.querySelector(".recruitRemainingTime___cL5_3");
    const waitEl    = card.querySelector(".waiting___iXg1r, .peopleJoined___E4a2P");
    if (!recruitEl) return null;

    const remaining    = recruitEl.textContent.trim();
    const waitText     = waitEl ? waitEl.textContent.trim() : "0";
    const waitingCount = parseInt(waitText, 10) || 0;
    const idleDays     = getIdleDays(remaining, waitingCount);
    return { idleDays, waitingCount };
  }

  function parseTimeToSeconds(timeText) {
    if (!timeText) return 0;
    const parts = timeText.split(":").map(Number);
    if (parts.length !== 4) return 0;
    const [dd, hh, mm, ss] = parts;
    return dd * 86400 + hh * 3600 + mm * 60 + ss;
  }

  function getIdleDays(remaining, waitingCount) {
    const totalSeconds    = parseTimeToSeconds(remaining);
    const occupiedSeconds = waitingCount * 86400;
    let idleSeconds       = totalSeconds - occupiedSeconds;
    if (idleSeconds < 0) idleSeconds = 0;
    return idleSeconds / 86400;
  }

  function calculateIdleTime(timeText, waitingCount) {
    if (!timeText || timeText === "") return "未知";
    const parts = timeText.split(":").map(Number);
    if (parts.length !== 4) return "无效时间";
    const [dd, hh, mm, ss] = parts;
    const totalSeconds    = dd * 86400 + hh * 3600 + mm * 60 + ss;
    const occupiedSeconds = waitingCount * 86400;
    let idleSeconds       = totalSeconds - occupiedSeconds;
    if (idleSeconds < 0) idleSeconds = 0;

    const days    = Math.floor(idleSeconds / 86400);
    const hours   = Math.floor((idleSeconds % 86400) / 3600);
    const minutes = Math.floor((idleSeconds % 3600) / 60);
    const seconds = idleSeconds % 60;
    const format  = (num) => num.toString().padStart(2, "0");
    return `${days}天 ${format(hours)}:${format(minutes)}:${format(seconds)}`;
  }

  function calcLocalTime(text) {
    if (!text || text === "") return "未知";
    const parts = text.split(":").map(Number);
    if (parts.length !== 4) return "无效时间";
    const [dd, hh, mm, ss] = parts;
    const totalSeconds = dd * 86400 + hh * 3600 + mm * 60 + ss;
    const end    = new Date(Date.now() + totalSeconds * 1000);
    const month  = String(end.getMonth() + 1).padStart(2, "0");
    const day    = String(end.getDate()).padStart(2, "0");
    const hour   = String(end.getHours()).padStart(2, "0");
    const minute = String(end.getMinutes()).padStart(2, "0");
    return `${month}-${day} ${hour}:${minute}`;
  }

  function getIdleColor(idleDays) {
    if (idleDays < 1) return COLORS.IDLE.good;
    if (idleDays >= 1 && idleDays <= 2) return COLORS.IDLE.warning;
    return COLORS.IDLE.bad;
  }

  function formatRecruitingTimer(waitingCount) {
    const totalSeconds = waitingCount * 86400;
    const days    = Math.floor(totalSeconds / 86400);
    const hours   = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    return `${formatTime(days)}:${formatTime(hours)}:${formatTime(minutes)}:${formatTime(seconds)}`;
  }

  function getLocalDisplayInfo(crimeName, status, waitingCount, remaining, card) {
    if (OC_NOT_DO.has(crimeName)) {
      return { text: "这个OC不做", title: "该OC被标记为不参与", bgColor: COLORS.SPECIAL };
    }

    if (card && RESTRICTION_OC_LIST.has(crimeName)) {
      const notOpening = card.querySelector(".notOpening____hcIm");
      if (notOpening) {
        const memberCount = notOpening.querySelectorAll(".validSlot___Qgbiv").length;
        if (memberCount === 0) {
          return { text: "这个OC不做", title: "该OC被标记为不参与", bgColor: COLORS.SPECIAL };
        }
      }
    }

    if (status === "paused" || status === "recruiting") {
      return { text: "现在加入立刻开跑！", title: "当前组织犯罪暂停或招募中，加入后立即开始", bgColor: COLORS.IDLE.good };
    }
    if (status === "expiring") {
      return { text: "即将过期！建议加入！", title: "当前组织犯罪即将过期，建议立即加入", bgColor: COLORS.IDLE.good };
    }
    if (status === "active") {
      if (waitingCount === 0) {
        return { text: "结束于 " + calcLocalTime(remaining), title: "本地结束时间", bgColor: statusColor(status) };
      }
      const idleDays = getIdleDays(remaining, waitingCount);
      return {
        text: "空转 " + calculateIdleTime(remaining, waitingCount),
        title: `加入后空转时间 = 倒计时 - 剩余空位数×24小时 (剩余空位: ${waitingCount})`,
        bgColor: getIdleColor(idleDays),
      };
    }
    return { text: "未知", title: "", bgColor: statusColor(status) };
  }

  function getBoxShadowStyle(cprStatus, idleDays) {
    if (cprStatus === "green" || cprStatus === "yellow") {
      if (idleDays < 1 && cprStatus === "green") return `inset 0 0 0 2px ${COLORS.JOIN_BOX.green}`;
      if (idleDays >= 1 && idleDays < 2)          return `inset 0 0 0 2px ${COLORS.JOIN_BOX.warning}`;
      if (idleDays > 2)                            return `inset 0 0 0 2px ${COLORS.JOIN_BOX.red}`;
    } else if (cprStatus === "red") {
      return `inset 0 0 0 2px ${COLORS.JOIN_BOX.red}`;
    }
    return "";
  }

  function applyCustomColorToOverlay(o) {
    o.statusEl.style.backgroundColor = COLOR_CRIME_NAME_BG;
    o.statusEl.style.color           = COLOR_CRIME_NAME_TEXT;
    o.timerEl.style.backgroundColor  = COLOR_CRIME_NAME_BG;
    o.timerEl.style.color            = COLOR_CRIME_NAME_TEXT;
    o.nameEl.style.backgroundColor   = COLOR_CRIME_NAME_BG;
    o.nameEl.style.color             = COLOR_CRIME_NAME_TEXT;
    o.levelEl.style.backgroundColor  = COLOR_CRIME_NAME_BG;
    o.levelEl.style.color            = COLOR_CRIME_NAME_TEXT;
  }

  function getDisableInfo(isSpecial, cprStatus, playerCPR, cprRange) {
    if (isSpecial) return { shouldDisable: true, disableReason: "特殊OC，不参与" };

    if (cprStatus === "red" && cprRange && playerCPR !== null) {
      const [greenMin, greenMax] = cprRange.greenRange;
      if (playerCPR < greenMin) return { shouldDisable: true,  disableReason: "CPR不合适" };
      if (playerCPR > greenMax) return { shouldDisable: false, disableReason: "" };
    }

    if (cprStatus === "red" && (!cprRange || playerCPR === null)) {
      return { shouldDisable: true, disableReason: "CPR数据缺失" };
    }

    return { shouldDisable: false, disableReason: "" };
  }

  // ==================== 状态判断 ====================

  function getStatus(card) {
    const phase = card.querySelector(".phase___hNuQ7");
    if (!phase) return "";
    const icon = phase.querySelector(".iconContainer___Pgf1r");
    if (icon) return icon.getAttribute("aria-label");
    return "";
  }

  function statusIcon(status) {
    if (status === "paused")             return "⏸ 暂停中";
    if (status === "active")             return "▶ 进行中";
    if (status === "recruiting")         return "⏹ 招募中";
    if (status === "expiring")           return "⚠︎ 过期中";
    if (status === "member unavailable") return "⏳︎ 等玩家";
    return "❓ 未知";
  }

  function statusColor(status) {
    if (status === "paused" || status === "member unavailable") return "#757947";
    if (status === "active")     return "#62a362";
    if (status === "recruiting") return "#4682b4";
    if (status === "expiring")   return "#c92a2a";
    return "#033649";
  }

  // ==================== 核心功能函数 ====================

  function applyCornerNumbers(card) {
    const notOpening = card.querySelector(".notOpening____hcIm");
    if (!notOpening) return;

    const titleEl  = card.querySelector(".panelTitle____Ko9_");
    const crimeName= titleEl ? titleEl.textContent.trim() : "Unknown";

    notOpening.style.overflow = "visible";

    Array.from(notOpening.children).forEach((child) => {
      const cs = getComputedStyle(child);
      if (cs.position === "static") child.style.position = "relative";
      child.style.overflow = "visible";

      const jobNameEl  = child.querySelector(".title___d55Wy");
      const jobName    = jobNameEl ? jobNameEl.textContent.trim() : "Unknown";
      const jobInfluence = Math.round(getInfluence(crimeName, jobName));

      child.querySelectorAll(".oc-corner-index").forEach((n) => n.remove());

      const badge = document.createElement("div");
      badge.className = "oc-corner-index";
      badge.textContent = jobInfluence.toString();

      const cprStatus = checkCPRRangeStatus(card, crimeName, jobName);
      let bgColor = COLORS.CPR.default;
      if (cprStatus === "yellow") bgColor = COLORS.CPR.yellow;
      else if (cprStatus === "green") bgColor = COLORS.CPR.green;
      else if (cprStatus === "red")   bgColor = COLORS.CPR.red;

      Object.assign(badge.style, {
        position: "absolute", right: "-6px", bottom: "-6px", zIndex: "5",
        padding: "2px 6px", lineHeight: "1", fontSize: "12px", fontWeight: "700",
        color: "#fff", background: bgColor, borderRadius: "999px",
        boxShadow: "0 0 0 2px rgba(0,0,0,0.35)", pointerEvents: "auto", userSelect: "none",
      });

      const statusInfo = getJobStatusInfo(card, crimeName, jobName);
      if (statusInfo) badge.title = statusInfo;

      child.appendChild(badge);
    });
  }

  function ensureOverlay(card) {
    const scenario = card.querySelector(".scenario___xSDuk");
    if (!scenario) return;
    if (scenario.querySelector("[data-oc-overlay]")) return;
    if (scenario.querySelector(".failed___vUWp4")) return;
    if (scenario.querySelector(".success___AwcQT")) return;

    Array.from(scenario.children).forEach((child) => { child.style.display = "none"; });

    scenario.style.position = "relative";
    const overlay = document.createElement("div");
    overlay.dataset.ocOverlay = "1";
    Object.assign(overlay.style, {
      display: "flex", alignItems: "flex-start", flexWrap: "wrap", gap: "6px",
      padding: "8px 8px", background: "rgba(255, 255, 255, 0.45)",
      fontSize: "12px", color: "#fff", pointerEvents: "none",
      width: "100%", maxWidth: "100%", boxSizing: "border-box",
    });

    const makeBlock = (el, minWidth = "auto", flex = "0 0 auto") => {
      Object.assign(el.style, {
        display: "block", padding: "4px 6px", borderRadius: "4px",
        minWidth, flex, textAlign: "center", whiteSpace: "nowrap",
      });
      return el;
    };

    const statusEl = makeBlock(document.createElement("span"), "60px", "0 0 auto");
    const timerEl  = makeBlock(document.createElement("span"), "70px", "0 0 auto");
    timerEl.style.fontVariantNumeric = "tabular-nums";
    const localEl  = makeBlock(document.createElement("span"), "0", "1 1 auto");
    localEl.style.overflow  = "hidden";
    localEl.style.maxWidth  = "calc(100% - 136px)";
    const nameEl   = makeBlock(document.createElement("span"), "0", "1 1 auto");
    nameEl.style.overflow    = "hidden";
    nameEl.style.textOverflow= "ellipsis";
    nameEl.style.maxWidth    = "calc(100% - 52px)";
    const levelEl  = makeBlock(document.createElement("span"), "40px", "0 0 auto");
    levelEl.style.fontWeight = "700";

    const firstGroup = document.createElement("div");
    Object.assign(firstGroup.style, { display: "flex", alignItems: "center", gap: "6px", flex: "1 1 auto", minWidth: "0" });
    firstGroup.append(statusEl, timerEl, localEl);

    const secondGroup = document.createElement("div");
    Object.assign(secondGroup.style, { display: "flex", alignItems: "center", gap: "6px", flex: "1 1 auto", minWidth: "0" });
    secondGroup.append(nameEl, levelEl);

    overlay.append(firstGroup, secondGroup);
    scenario.appendChild(overlay);

    scenario._ocOverlay = { statusEl, timerEl, localEl, nameEl, levelEl };
  }

  function updateOverlay(card) {
    const scenario = card.querySelector(".scenario___xSDuk");
    if (!scenario || !scenario._ocOverlay) return;
    const o = scenario._ocOverlay;

    const titleEl  = card.querySelector(".panelTitle____Ko9_");
    const levelVal = card.querySelector(".levelValue___r5hps");
    const timerSrc = card.querySelector(".title___b7wYN");

    const crimeName  = titleEl  ? titleEl.textContent.trim()  : "Unknown";
    const crimeLevel = levelVal ? levelVal.textContent.trim() : "?";
    const status     = getStatus(card);
    const remaining  = timerSrc ? timerSrc.textContent.trim() : "";

    const waitingSlots = card.querySelectorAll(".waitingJoin___nUKtz");
    const waitingCount = waitingSlots.length;

    o.statusEl.textContent       = statusIcon(status);
    o.statusEl.style.backgroundColor = statusColor(status);

    if (status === "recruiting") {
      o.timerEl.textContent = formatRecruitingTimer(waitingCount);
    } else {
      o.timerEl.textContent = remaining;
    }
    o.timerEl.style.backgroundColor = statusColor(status);

    const localInfo = getLocalDisplayInfo(crimeName, status, waitingCount, remaining, card);
    o.localEl.textContent        = localInfo.text;
    o.localEl.title              = localInfo.title;
    o.localEl.style.backgroundColor = localInfo.bgColor;

    if (isUseLevelColor && levelVal) {
      const levelColor = window.getComputedStyle(levelVal).color || "inherit";
      o.nameEl.style.backgroundColor  = levelColor;
      o.nameEl.style.color            = "#fff";
      o.levelEl.style.backgroundColor = levelColor;
      o.levelEl.style.color           = "#fff";
    } else {
      o.nameEl.style.backgroundColor  = COLOR_CRIME_NAME_BG;
      o.nameEl.style.color            = COLOR_CRIME_NAME_TEXT;
      o.levelEl.style.backgroundColor = COLOR_CRIME_NAME_BG;
      o.levelEl.style.color           = COLOR_CRIME_NAME_TEXT;
    }

    o.nameEl.textContent  = crimeName;
    o.levelEl.textContent = `Lv.${crimeLevel}`;

    if (!isUseLevelColor) applyCustomColorToOverlay(o);

    if (timerSrc && !o._observer) {
      o._observer = new MutationObserver(() => {
        const currentStatus      = getStatus(card);
        const currentRemaining   = timerSrc.textContent.trim();
        const currentWaitingSlots= card.querySelectorAll(".waitingJoin___nUKtz");
        const currentWaitingCount= currentWaitingSlots.length;

        o.statusEl.textContent           = statusIcon(currentStatus);
        o.statusEl.style.backgroundColor = statusColor(currentStatus);

        if (currentStatus === "recruiting") {
          o.timerEl.textContent = formatRecruitingTimer(currentWaitingCount);
        } else {
          o.timerEl.textContent = currentRemaining;
        }

        const updatedLocalInfo = getLocalDisplayInfo(crimeName, currentStatus, currentWaitingCount, currentRemaining, card);
        o.localEl.textContent        = updatedLocalInfo.text;
        o.localEl.title              = updatedLocalInfo.title;
        o.localEl.style.backgroundColor = updatedLocalInfo.bgColor;

        applyCornerNumbers(card);
        disableJoinButtons(card);
        applyJoinButtonHighlights(card);

        if (!isUseLevelColor) applyCustomColorToOverlay(o);
      });
      o._observer.observe(timerSrc, { childList: true, characterData: true, subtree: true });
    }
  }

  function applyJoinButtonHighlights(card) {
    const crimeName  = card.querySelector(".panelTitle____Ko9_")?.textContent.trim() || "";
    const timerEl    = card.querySelector(".title___b7wYN");
    const remaining  = timerEl ? timerEl.textContent.trim() : "";
    const waitingSlots = card.querySelectorAll(".waitingJoin___nUKtz");
    const waitingCount = waitingSlots.length;

    if (waitingCount === 0 || !remaining) return;

    const idleDays = getIdleDays(remaining, waitingCount);

    waitingSlots.forEach((slot) => {
      const joinBtn   = slot.querySelector(".joinButton___HHfqg");
      if (!joinBtn) return;
      const jobNameEl = slot.querySelector(".title___d55Wy");
      if (!jobNameEl) return;
      const jobName   = jobNameEl.textContent.trim();
      const cprStatus = checkCPRRangeStatus(card, crimeName, jobName);

      joinBtn.style.boxShadow = "";
      const boxShadow = getBoxShadowStyle(cprStatus, idleDays);
      if (boxShadow) joinBtn.style.boxShadow = boxShadow;
    });
  }

  function applyPlanningIconCheck(card) {
    if (getCurrentTab() === "completed") return;

    card.querySelectorAll(".wrapper___QkQL5").forEach((wrapper) => {
      wrapper.style.boxShadow = "";
      const titleEl = wrapper.querySelector(".title___d55Wy");
      if (titleEl) titleEl.style.color = "";

      const slotIcon = wrapper.querySelector(".slotIcon___WefBk");
      const slotBody = wrapper.querySelector(".slotBody___qy1ah");
      if (!slotIcon || !slotBody) return;

      const hasPlanning  = slotIcon.querySelector(".planning___r8pY3") !== null;
      const hasValidSlot = slotBody.classList.contains("validSlot___Qgbiv");

      if (!hasPlanning && hasValidSlot && titleEl) {
        titleEl.style.color = "#ff0000";
      }
    });
  }

  function getCurrentTab() {
    const buttons = document.querySelectorAll(".button___QqDaS");
    for (const btn of buttons) {
      if (btn.classList.contains("active___ILnLJ")) {
        const tabName = btn.querySelector(".tabName___Ri9Gx");
        if (tabName) {
          const text = tabName.textContent.trim().toLowerCase();
          if (text.includes("recruiting")) return "recruiting";
          if (text.includes("planning"))   return "planning";
          if (text.includes("completed"))  return "completed";
        }
      }
    }
    return "unknown";
  }

  function hasInvalidPlanningSlots(card) {
    if (getCurrentTab() === "recruiting" || getCurrentTab() === "completed") return false;

    const wrappers = card.querySelectorAll(".wrapper___QkQL5");
    for (const wrapper of wrappers) {
      const slotIcon = wrapper.querySelector(".slotIcon___WefBk");
      const slotBody = wrapper.querySelector(".slotBody___qy1ah");
      if (!slotIcon || !slotBody) continue;

      const hasPlanning  = slotIcon.querySelector(".planning___r8pY3") !== null;
      const hasValidSlot = slotBody.classList.contains("validSlot___Qgbiv");
      if (!hasPlanning && hasValidSlot) return true;
    }
    return false;
  }

  function hasManagerCareLowCPR(card) {
    if (!MANAGER_MODE_ENABLED) return false;

    const crimeName = card.querySelector(".panelTitle____Ko9_")?.textContent.trim() || "";
    if (!MANAGER_CARE.has(crimeName)) return false;

    const wrappers = card.querySelectorAll(".wrapper___QkQL5");
    for (const wrapper of wrappers) {
      const slotBody = wrapper.querySelector(".slotBody___qy1ah");
      if (!slotBody || !slotBody.classList.contains("validSlot___Qgbiv")) continue;

      const jobNameEl = wrapper.querySelector(".title___d55Wy");
      if (!jobNameEl) continue;
      const jobName   = jobNameEl.textContent.trim();

      const cprRange  = getCPRRange(crimeName, jobName);
      if (!cprRange) continue;

      const playerCPR = getPlayerCPR(card, jobName);
      if (playerCPR === null) continue;

      const [yellowMin] = cprRange.yellowRange;
      if (playerCPR < yellowMin) return true;
    }
    return false;
  }

  function disableJoinButtons(card) {
    card.querySelectorAll("[data-oc-force-disabled]").forEach((btn) => {
      delete btn.dataset.ocForceDisabled;
      btn.removeAttribute("title");
    });

    const crimeName = card.querySelector(".panelTitle____Ko9_")?.textContent.trim() || "";
    const isSpecial = OC_NOT_DO.has(crimeName);

    const waitingJoins = card.querySelectorAll(".waitingJoin___nUKtz");

    waitingJoins.forEach((wj) => {
      const joinBtn   = wj.querySelector(".joinButton___HHfqg");
      if (!joinBtn) return;
      joinBtn.removeAttribute("title");

      const jobNameEl = wj.querySelector(".title___d55Wy");
      if (!jobNameEl) return;
      const jobName   = jobNameEl.textContent.trim();

      const { shouldDisable } = getDisableInfo(
        isSpecial,
        checkCPRRangeStatus(card, crimeName, jobName),
        getPlayerCPR(card, jobName),
        getCPRRange(crimeName, jobName),
      );

      const statusInfo = getJobStatusInfo(card, crimeName, jobName);
      if (statusInfo) joinBtn.title = statusInfo;

      if (shouldDisable) {
        joinBtn.disabled = true;
        joinBtn.dataset.ocForceDisabled = "true";
      }
    });
  }

  // ==================== 排序函数 ====================

  function sortCrimeCards() {
    const firstCard = document.querySelector("[data-oc-id]");
    if (!firstCard) return;
    const container = firstCard.parentNode;
    const cards = Array.from(container.children).filter(
      (child) => child.matches && child.matches("[data-oc-id]"),
    );
    if (cards.length <= 1) return;

    const weight = { "": 0, expiring: 1, paused: 2, recruiting: 3, active: 4 };

    const getActiveSortValue = (card) => {
      const timerEl      = card.querySelector(".title___b7wYN");
      const remaining    = timerEl ? timerEl.textContent.trim() : "";
      const waitingSlots = card.querySelectorAll(".waitingJoin___nUKtz");
      const waitingCount = waitingSlots.length;
      if (waitingCount === 0) return 9999;
      return getIdleDays(remaining, waitingCount);
    };

    const getGroup = (card) => {
      const crimeName = card.querySelector(".panelTitle____Ko9_")?.textContent.trim() || "";

      if (hasInvalidPlanningSlots(card)) return 0;
      if (hasManagerCareLowCPR(card))    return 0;
      if (OC_NOT_DO.has(crimeName))      return 4;

      if (RESTRICTION_OC_LIST.has(crimeName)) {
        const notOpening = card.querySelector(".notOpening____hcIm");
        if (notOpening) {
          const memberCount = notOpening.querySelectorAll(".validSlot___Qgbiv").length;
          if (memberCount === 0) return 5;
        }
      }

      const waitingSlots = card.querySelectorAll(".waitingJoin___nUKtz");
      if (waitingSlots.length === 0) return 2;

      let hasGreenYellow = false;
      let hasRed  = false;
      let hasNull = false;

      for (const slot of waitingSlots) {
        const jobNameEl = slot.querySelector(".title___d55Wy");
        if (!jobNameEl) continue;
        const jobName = jobNameEl.textContent.trim();
        const status  = checkCPRRangeStatus(card, crimeName, jobName);
        if (status === "green" || status === "yellow") { hasGreenYellow = true; break; }
        else if (status === "red") hasRed = true;
        else hasNull = true;
      }

      if (hasGreenYellow)      return 1;
      if (hasRed && !hasNull)  return 3;
      return 2;
    };

    cards.sort((a, b) => {
      const groupA = getGroup(a);
      const groupB = getGroup(b);
      if (groupA !== groupB) return groupA - groupB;

      const statusA  = getStatus(a);
      const statusB  = getStatus(b);
      const weightA  = weight[statusA] || 5;
      const weightB  = weight[statusB] || 5;
      if (weightA !== weightB) return weightA - weightB;

      if (statusA === "active" && statusB === "active") {
        return getActiveSortValue(a) - getActiveSortValue(b);
      }
      return 0;
    });

    cards.forEach((card) => container.appendChild(card));
  }

  function applyOverlays() {
    const currentTab     = getCurrentTab();
    const isCompletedPage= currentTab === "completed";

    const cards = document.querySelectorAll("[data-oc-id]");
    cards.forEach((c) => {
      if (isCompletedPage) {
        applyCornerNumbers(c);
      } else {
        applyCornerNumbers(c);
        if (isShowOverlay) { ensureOverlay(c); updateOverlay(c); }
        disableJoinButtons(c);
        applyJoinButtonHighlights(c);
        applyPlanningIconCheck(c);
      }
    });
    if (!isCompletedPage) requestAnimationFrame(() => sortCrimeCards());
  }

  // ==================== 卡片列表监听 ====================

  let listAppearObserver  = null;
  let listRemovalObserver = null;
  let currentListElement  = null;
  let processedCardIds    = new Set();

  function startWatchingForCrimesList(callback) {
    if (listAppearObserver) listAppearObserver.disconnect();
    let lastRun  = 0;
    const interval = 200;
    listAppearObserver = new MutationObserver(() => {
      const now = Date.now();
      if (now - lastRun < interval) return;
      lastRun = now;
      const list = document.querySelectorAll("[data-oc-id]");
      if (list.length > 0) {
        const first = list[0];
        if (!currentListElement) {
          if (isDebugMode) console.log("[data-oc-id] 出现了,一共 " + list.length + " 个");
          currentListElement = first;
          list.forEach((card) => { processedCardIds.add(card.dataset.ocId); });
          onCrimesListAppeared(first, callback);
          watchCrimesListRemoval(first, callback);
        } else {
          const newCards = [];
          list.forEach((card) => {
            const cardId = card.dataset.ocId;
            if (!processedCardIds.has(cardId)) {
              newCards.push(card);
              processedCardIds.add(cardId);
            }
          });
          if (newCards.length > 0) {
            if (isDebugMode) console.log("[data-oc-id] 检测到新卡片 " + newCards.length + " 个");
            newCards.forEach((card) => { applyOneOverlay(card); });
            requestAnimationFrame(() => sortCrimeCards());
          }
        }
      }
    });
    listAppearObserver.observe(document.body, { childList: true, subtree: true });
    if (isDebugMode) console.log("🔍 开始监听 [data-oc-id] 的出现和变化");
  }

  function watchCrimesListRemoval(listElement, callback) {
    const parent = listElement.parentNode;
    if (!parent) {
      currentListElement = null;
      processedCardIds.clear();
      return startWatchingForCrimesList(callback);
    }
    let lastRun  = 0;
    const interval = 200;
    listRemovalObserver = new MutationObserver(() => {
      const now = Date.now();
      if (now - lastRun < interval) return;
      lastRun = now;
      if (!document.body.contains(listElement)) {
        if (isDebugMode) console.log("[data-oc-id] 被移除了");
        listRemovalObserver.disconnect();
        currentListElement = null;
        processedCardIds.clear();
        startWatchingForCrimesList(callback);
      }
    });
    listRemovalObserver.observe(parent, { childList: true, subtree: true });
    if (isDebugMode) console.log("👀 开始监听 [data-oc-id] 的消失与变化");
  }

  function applyOneOverlay(card) {
    const currentTab      = getCurrentTab();
    const isCompletedPage = currentTab === "completed";
    if (isCompletedPage) {
      applyCornerNumbers(card);
    } else {
      applyCornerNumbers(card);
      if (isShowOverlay) { ensureOverlay(card); updateOverlay(card); }
      disableJoinButtons(card);
      applyJoinButtonHighlights(card);
      applyPlanningIconCheck(card);
    }
  }

  function onCrimesListAppeared(root, callback) {
    callback(root);
  }

  // ==================== 管理员控制（MANAGER_MODE_ENABLED = true 时生效） ====================

  let customControlContainer = null;
  let uploadButtonElement     = null;

  function createCustomControl() {
    if (!MANAGER_MODE_ENABLED) return null;
    if (customControlContainer) return customControlContainer;

    const difficultyDesc = document.querySelector(".currentDifficultyDescription___itwYT");
    if (!difficultyDesc) return null;
    const parent = difficultyDesc.parentElement;
    if (!parent) return null;

    difficultyDesc.style.display = "none";

    customControlContainer = document.createElement("div");
    customControlContainer.className = "custom-control-container";
    Object.assign(customControlContainer.style, { display: "flex", alignItems: "center", gap: "8px" });

    const toggleBtn = document.createElement("button");
    toggleBtn.type      = "button";
    toggleBtn.className = "custom-toggle-btn";
    updateToggleButtonText(toggleBtn);
    Object.assign(toggleBtn.style, {
      padding: "4px 8px", fontSize: "12px", borderRadius: "4px",
      border: "1px solid #666",
      background: isDynamicRestrictionEnabled ? "#62a362" : "#757575",
      color: "#fff", cursor: "pointer",
    });
    toggleBtn.onclick = toggleRestrictionMode;

    // TODO: 如需上传功能，替换下方 uploadBtn.onclick 中的逻辑（或接入自定义后端）
    const uploadBtn = document.createElement("button");
    uploadBtn.type      = "button";
    uploadBtn.className = "custom-upload-btn";
    uploadBtn.textContent = "上传";
    Object.assign(uploadBtn.style, {
      padding: "4px 8px", fontSize: "12px", borderRadius: "4px",
      border: "1px solid #666", background: "#4682b4", color: "#fff", cursor: "pointer",
    });
    uploadBtn.onclick    = uploadRestrictionStatus;
    uploadButtonElement  = uploadBtn;

    customControlContainer.appendChild(toggleBtn);
    customControlContainer.appendChild(uploadBtn);
    parent.insertBefore(customControlContainer, difficultyDesc);

    return customControlContainer;
  }

  function updateToggleButtonText(btn) {
    btn.textContent = isDynamicRestrictionEnabled ? "开启动态限制" : "关闭动态限制";
  }

  function toggleRestrictionMode() {
    isDynamicRestrictionEnabled = !isDynamicRestrictionEnabled;
    GM_setValue(GM_STORAGE_KEYS.DYNAMIC_RESTRICTION, isDynamicRestrictionEnabled);

    if (customControlContainer) {
      const toggleBtn = customControlContainer.querySelector(".custom-toggle-btn");
      if (toggleBtn) {
        toggleBtn.style.background = isDynamicRestrictionEnabled ? "#62a362" : "#757575";
        updateToggleButtonText(toggleBtn);
      }
    }

    if (isDebugMode) console.log(`[限制模式] 已切换为: ${isDynamicRestrictionEnabled ? "开启" : "关闭"}`);
  }

  function uploadRestrictionStatus() {
    if (!MANAGER_MODE_ENABLED) {
      console.log("[上传] 非管理员模式，跳过上传");
      return;
    }

    // TODO: JSON 方案无内置上传后端，如需上传功能，在此实现向你的服务端写数据的逻辑
    console.warn("[上传] JSON 模式暂无上传后端，如需此功能请自行实现。");

    if (uploadButtonElement) {
      uploadButtonElement.textContent = "无后端";
      uploadButtonElement.style.background = "#999";
      setTimeout(() => {
        uploadButtonElement.textContent = "上传";
        uploadButtonElement.style.background = "#4682b4";
      }, 2000);
    }
  }

  function watchForCustomControl() {
    const checkAndCreate = () => {
      const difficultyDesc = document.querySelector(".currentDifficultyDescription___itwYT");
      if (difficultyDesc && !customControlContainer) createCustomControl();
    };
    setTimeout(checkAndCreate, 500);
    const observer = new MutationObserver(() => { checkAndCreate(); });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // ==================== 启动 ====================
  initData();
})();
