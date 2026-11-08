// ==UserScript==
// @name         托恩帮派犯罪简化显示 - SH专供
// @namespace    http://tampermonkey.net/
// @version      1.2.2
// @description  SH专供
// @author       ziyee原创 | mingMingMing抄袭魔改
// @match        https://www.torn.com/factions.php?step=your*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @connect      raw.giteeusercontent.com
// @updateURL    https://raw.giteeusercontent.com/xiao_ming007/torn-oc-dafuofan/raw/master/sh-oc-plug.user.js
// @downloadURL  https://raw.giteeusercontent.com/xiao_ming007/torn-oc-dafuofan/raw/master/sh-oc-plug.user.js
// ==/UserScript==

(function () {
  "use strict";

  // ==================== 用户配置 ====================
  const MANAGER_MODE_ENABLED = false; // 管理员模式（true = 显示上传按钮，false = 只读）
  const isDebugMode = false;          // 调试模式（开启后显示更多日志）
  const isShowOverlay = true;         // 是否启用简化覆盖层
  const isUseLevelColor = false;      // 是否使用等级原本颜色（false 则使用自定义固定色）
  const isLocal = false;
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
    STATUS: {
      active:            "#62a362", // 绿色 - 进行中
      paused:            "#b07d2a", // 暗橙色 - 暂停中
      recruiting:        "#4682b4", // 蓝色 - 招募中
      expiring:          "#9b59b6", // 紫色 - 过期中（红色留给不做的OC）
      memberUnavailable: "#757947", // 暗橄榄绿 - 等玩家
      unknown:           "#033649", // 深青色 - 未知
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
    PLUGIN_INFO:        "json_PLUGIN_INFO_SH",
  };

  // ==================== 运行时数据变量 ====================
  let OC_NOT_DO = new Set([]);
  let RESTRICTION_OC_LIST = new Set([]);
  let MANAGER_CARE = new Set([]);
  let INFLUENCE = {};
  let CPRRange = {};

  let isDynamicRestrictionEnabled = GM_getValue(GM_STORAGE_KEYS.DYNAMIC_RESTRICTION, false);

  // ==================== 兜底默认数据（JSON 拉取失败时使用，同时用于本地调试） ====================
  const DEFAULT_OC_NOT_DO = [
    "No Reserve",
  ];
  const DEFAULT_RESTRICTION_OC_LIST = [];
  const DEFAULT_MANAGER_CARE = [];
  const DEFAULT_INFLUENCE = {
    "Ship Happens":            { "Hustler": 25.98, "Assassin": 3.29, "Interrogator": 39.45, "Engineer": 15.62, "Spy": 15.66 },
    "Mob Mentality":           { "Looter #1": 33.9665, "Looter #2": 26.4885, "Looter #3": 18.3644, "Looter #4": 21.1805 },
    "Pet Project":             { "Kidnapper": 30.9268, "Muscle": 32.6288, "Picklock": 36.4444 },
    "First Aid and Abet":      { "Picklock": 26.0403, "Decoy": 30.7307, "Pickpocket": 43.229 },
    "Cash Me if You Can":      { "Thief #1": 54.1813, "Thief #2": 28.0422, "Lookout": 17.7764 },
    "Best of the Lot":         { "Picklock": 20.7337, "Car Thief": 19.5329, "Muscle": 43.6766, "Imitator": 16.0569 },
    "Market Forces":           { "Enforcer": 29.4021, "Negotiator": 27.229, "Lookout": 16.3665, "Arsonist": 4.4564, "Muscle": 22.546 },
    "Smoke and Wing Mirrors":  { "Car Thief": 50.8951, "Imitator": 27.1075, "Hustler #1": 9.0004, "Hustler #2": 12.997 },
    "Snow Blind":              { "Hustler": 48.4053, "Imitator": 34.569, "Muscle #1": 8.5129, "Muscle #2": 8.5128 },
    "Leave No Trace":          { "Techie": 29.011, "Negotiator": 34.1307, "Imitator": 36.8583 },
    "Counter Offer":           { "Robber": 35.9451, "Looter": 6.9988, "Hacker": 12.1275, "Picklock": 16.5353, "Engineer": 28.3934 },
    "Guardian Ángels":         { "Enforcer": 27.4044, "Hustler": 42.1025, "Engineer": 30.4931 },
    "Honey Trap":              { "Enforcer": 26.9843, "Muscle #1": 30.8656, "Muscle #2": 42.1502 },
    "Bidding War":             { "Robber #1": 7.101, "Driver": 12.5356, "Robber #2": 22.873, "Robber #3": 31.6705, "Bomber #1": 7.847, "Bomber #2": 17.9729 },
    "Sneaky Git Grab":         { "Imitator": 17.5398, "Pickpocket": 50.8319, "Hacker": 14.4818, "Techie": 17.1465 },
    "Blast from the Past":     { "Picklock #1": 10.8488, "Hacker": 12.0566, "Engineer": 24.0156, "Bomber": 15.6171, "Muscle": 34.5882, "Picklock #2": 2.8738 },
    "Break the Bank":          { "Robber": 12.6969, "Muscle #1": 13.5197, "Muscle #2": 10.1035, "Thief #1": 2.9307, "Muscle #3": 31.6526, "Thief #2": 29.0965 },
    "Stacking the Deck":       { "Cat Burglar": 23.4329, "Driver": 2.9567, "Hacker": 25.4383, "Imitator": 48.1721 },
    "Clinical Precision":      { "Imitator": 43.3153, "Cat Burglar": 18.9391, "Assassin": 16.0582, "Cleaner": 21.6875 },
    "Ace in the Hole":         { "Imitator": 21.0754, "Muscle #1": 18.2983, "Muscle #2": 24.6508, "Hacker": 28.3434, "Driver": 7.632 },
    "Window of Opportunity":   { "Engineer": 14.5534, "Looter #1": 19.5447, "Looter #2": 25.8023, "Muscle #1": 23.0868, "Muscle #2": 17.0128 },
    "Thou Shalt Not Steal":    { "Thief": 12.3966, "Pickpocket": 37.8568, "Picklock": 49.7465 },
    "Dish It Out":             { "Assassin": 37.338, "Engineer": 13.8671, "Muscle": 25.2438, "Saboteur #1": 14.6392, "Saboteur #2": 8.9117 },
    "Cleared for Takeoff":     { "Assassin": 18.1558, "Imitator": 24.939, "Interrogator": 25.1839, "Lookout": 8.3728, "Pickpocket": 12.032, "Techie": 11.3164 },
    "Lock Stock":              { "Muscle #1": 11.942, "Muscle #2": 11.942, "Hacker": 18.4076, "Smuggler": 17.4424, "Assassin": 40.266 },
    "Hostile Takeover":        { "Hacker": 11.1545, "Engineer": 15.2404, "Cat Burglar": 16.003, "Kidnapper": 12.9808, "Negotiator": 23.9526, "Muscle": 20.6687 },
  };
  const DEFAULT_CPRRange = {
    "Ship Happens": {
      "Hustler":       { greenRange: [65, 100], yellowRange: [0, 0] },
      "Assassin":      { greenRange: [60, 100], yellowRange: [0, 0] },
      "Engineer":      { greenRange: [60, 100], yellowRange: [0, 0] },
      "Interrogator":  { greenRange: [65, 100], yellowRange: [0, 0] },
      "Spy":           { greenRange: [65, 100], yellowRange: [0, 0] },
    },
    "Blast from the Past": {
      "Picklock #1":  { greenRange: [55, 100], yellowRange: [70, 100] },
      "Hacker":       { greenRange: [55, 100], yellowRange: [70, 100] },
      "Engineer":     { greenRange: [65, 100], yellowRange: [0, 0] },
      "Bomber":       { greenRange: [65, 100], yellowRange: [0, 0] },
      "Muscle":       { greenRange: [65, 100], yellowRange: [0, 0] },
      "Picklock #2":  { greenRange: [55, 100], yellowRange: [65, 100] },
    },
    "Break the Bank": {
      "Robber":     { greenRange: [65, 100], yellowRange: [0, 0] },
      "Muscle #1":  { greenRange: [65, 100], yellowRange: [0, 0] },
      "Muscle #2":  { greenRange: [60, 100], yellowRange: [0, 0] },
      "Thief #1":   { greenRange: [60, 100], yellowRange: [65, 100] },
      "Muscle #3":  { greenRange: [65, 100], yellowRange: [0, 0] },
      "Thief #2":   { greenRange: [65, 100], yellowRange: [0, 0] },
    },
    "Clinical Precision": {
      "Imitator":     { greenRange: [65, 100], yellowRange: [0, 0] },
      "Cat Burglar":  { greenRange: [60, 100], yellowRange: [0, 0] },
      "Assassin":     { greenRange: [60, 100], yellowRange: [0, 0] },
      "Cleaner":      { greenRange: [60, 100], yellowRange: [0, 0] },
    },
    "Window of Opportunity": {
      "Engineer":   { greenRange: [60, 100], yellowRange: [65, 100] },
      "Looter #1":  { greenRange: [55, 100], yellowRange: [74, 100] },
      "Looter #2":  { greenRange: [65, 100], yellowRange: [0, 0] },
      "Muscle #1":  { greenRange: [65, 100], yellowRange: [0, 0] },
      "Muscle #2":  { greenRange: [65, 100], yellowRange: [73, 100] },
    },
    "Cleared for Takeoff": {
      "Imitator":      { greenRange: [65, 100], yellowRange: [0, 0] },
      "Techie":        { greenRange: [55, 100], yellowRange: [72, 100] },
      "Pickpocket":    { greenRange: [55, 100], yellowRange: [72, 100] },
      "Lookout":       { greenRange: [55, 100], yellowRange: [65, 100] },
      "Assassin":      { greenRange: [65, 100], yellowRange: [0, 0] },
      "Interrogator":  { greenRange: [65, 100], yellowRange: [0, 0] },
    },
  };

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

    // 帮助按钮，插在状态按钮旁边
    if (!document.getElementById("oc-help-btn")) {
      const helpBtn = document.createElement("div");
      helpBtn.id = "oc-help-btn";
      helpBtn.textContent = "查看插件说明";
      Object.assign(helpBtn.style, {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "3px 8px",
        marginLeft: "6px",
        borderRadius: "4px",
        background: "#4a5568",
        color: "#fff",
        fontSize: "12px",
        fontWeight: "700",
        cursor: "pointer",
        flexShrink: "0",
        userSelect: "none",
      });
      helpBtn.addEventListener("click", showHelpModal);
      msgContainer.parentNode.insertBefore(helpBtn, msgContainer.nextSibling);
    }

    return msgContainer;
  }

  /**
   * 检查并展示公告（announcement 不为空时显示，每次数据加载后触发）
   * 同一条公告只展示一次（用 GM 存储记录已读 hash）
   */
  function showAnnouncement() {
    const info = GM_getValue(GM_STORAGE_KEYS.PLUGIN_INFO, null);
    const announcement = info?.announcement || "";
    if (!announcement.trim()) return;

    // 用公告内容的简单 hash 判断是否已读
    const seenKey = "oc_announcement_seen_SH";
    const seenHash = GM_getValue(seenKey, "");
    const currentHash = announcement.length + "_" + announcement.charCodeAt(0);
    if (seenHash === currentHash) return;

    if (document.getElementById("oc-announcement-banner")) return;

    const banner = document.createElement("div");
    banner.id = "oc-announcement-banner";
    Object.assign(banner.style, {
      position: "fixed", top: "0", left: "0", right: "0",
      background: "#2c3e50", color: "#fff",
      zIndex: "99999998",
      padding: "10px 16px",
      display: "flex", alignItems: "center", justifyContent: "space-between",
      fontSize: "13px", lineHeight: "1.5",
      boxShadow: "0 2px 8px rgba(0,0,0,0.4)",
    });

    banner.innerHTML = `
      <span>📢 ${announcement}</span>
      <button id="oc-announcement-close" style="background:rgba(255,255,255,0.2); border:none; color:#fff; padding:4px 10px; border-radius:4px; cursor:pointer; font-size:12px; margin-left:12px; flex-shrink:0;">知道了</button>
    `;

    document.body.appendChild(banner);

    document.getElementById("oc-announcement-close").addEventListener("click", () => {
      GM_setValue(seenKey, currentHash);
      banner.remove();
    });
  }

  function showHelpModal() {
    if (document.getElementById("oc-help-modal")) return;

    // 从存储读取，降级到硬编码默认值
    const info = GM_getValue(GM_STORAGE_KEYS.PLUGIN_INFO, null);
    const help = info?.help || {};
    const colors = help.colors || {};
    const features = help.features || [
      "OC 卡片和卡片内岗位均已自动排序，绿色优先",
      "空转时间：绿色 <1天，橙色 1-2天，红色 >2天",
      "红色横幅【这个OC不做】表示黑名单或高级无配置",
      "点击【已加载】可手动刷新云端数据",
      "点卡片上的【📖 任务描述】可查看 OC 原始任务描述",
    ];
    const howTo   = help.howTo   || "OC 卡片已按推荐程度自动排序，从上到下、从左到右找空位加入即可。";
    const contact = help.contact || "有 bug 请联系六神水和3明修复 🙏";

    const green  = colors.green  || "你的成功率在最佳区间，优先选择。如果有停转的绿色岗位，优先加停转的。";
    const yellow = colors.yellow || "成功率在可接受范围，绿色没有合适的再考虑黄色。同样优先停转的。";
    const red    = colors.red    || "成功率不达标，Join 按钮已禁用，请勿强行加入。";
    const black  = colors.black  || "该岗位无成功率配置（1-6 级 OC 常见），可以加入，按成功率高的优先。";

    const featuresHtml = features.map(f => {
      // 特殊处理"这个OC不做"高亮
      const highlighted = f.replace(
        /【这个OC不做】/g,
        `<span style="background:rgba(201,42,42,1); color:#fff; padding:1px 6px; border-radius:3px; font-size:12px;">这个OC不做</span>`
      );
      return `<li>${highlighted}</li>`;
    }).join("");

    const modal = document.createElement("div");
    modal.id = "oc-help-modal";
    Object.assign(modal.style, {
      position: "fixed", top: "0", left: "0", width: "100%", height: "100%",
      background: "rgba(0,0,0,0.6)", zIndex: "99999999",
      display: "flex", justifyContent: "center", alignItems: "center",
    });

    modal.innerHTML = `
      <div style="background:#2c3e50; color:#fff; border-radius:10px; width:90%; max-width:460px; padding:24px; font-family:inherit; box-shadow:0 10px 30px rgba(0,0,0,0.5); font-size:13px; line-height:1.7;">
        <div style="font-size:16px; font-weight:bold; margin-bottom:16px;">📖 大锅饭 OC 插件说明</div>

        <div style="margin-bottom:14px;">
          <div style="font-weight:bold; margin-bottom:6px;">如何找岗位</div>
          <div style="color:#ccc;">${howTo}</div>
        </div>

        <div style="margin-bottom:6px; font-weight:bold;">岗位圆点颜色含义</div>

        <div style="margin-bottom:10px; display:flex; align-items:flex-start; gap:8px;">
          <span style="display:inline-block; width:12px; height:12px; border-radius:50%; background:#62a362; flex-shrink:0; margin-top:3px;"></span>
          <div><span style="color:#62a362; font-weight:bold;">绿色 — 推荐加入</span><br><span style="color:#ccc;">${green}</span></div>
        </div>

        <div style="margin-bottom:10px; display:flex; align-items:flex-start; gap:8px;">
          <span style="display:inline-block; width:12px; height:12px; border-radius:50%; background:rgba(240,140,0,1); flex-shrink:0; margin-top:3px;"></span>
          <div><span style="color:rgba(240,140,0,1); font-weight:bold;">黄色 — 也能加</span><br><span style="color:#ccc;">${yellow}</span></div>
        </div>

        <div style="margin-bottom:10px; display:flex; align-items:flex-start; gap:8px;">
          <span style="display:inline-block; width:12px; height:12px; border-radius:50%; background:rgba(201,42,42,1); flex-shrink:0; margin-top:3px;"></span>
          <div><span style="color:rgba(201,42,42,1); font-weight:bold;">红色 — 别加</span><br><span style="color:#ccc;">${red}</span></div>
        </div>

        <div style="margin-bottom:14px; display:flex; align-items:flex-start; gap:8px;">
          <span style="display:inline-block; width:12px; height:12px; border-radius:50%; background:rgba(0,0,0,0.75); flex-shrink:0; margin-top:3px; box-shadow:0 0 0 1px #666;"></span>
          <div><span style="font-weight:bold;">黑色 — 无数据</span><br><span style="color:#ccc;">${black}</span></div>
        </div>

        <hr style="border-color:#444; margin:16px 0;">

        <div style="font-weight:bold; margin-bottom:8px;">其他功能</div>
        <ul style="color:#ccc; padding-left:18px; margin:0 0 14px 0;">${featuresHtml}</ul>

        <div style="color:#aaa; font-size:12px;">${contact}</div>

        <div style="text-align:right; margin-top:16px;">
          <button id="oc-help-close" style="padding:6px 16px; border:none; background:#62a362; color:#fff; border-radius:6px; cursor:pointer; font-size:13px;">关闭</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    document.getElementById("oc-help-close").addEventListener("click", () => modal.remove());
    modal.addEventListener("click", (e) => { if (e.target === modal) modal.remove(); });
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
            const pluginInfo         = data.PLUGIN_INFO        || null;

            GM_setValue(GM_STORAGE_KEYS.INFLUENCE,           influence);
            GM_setValue(GM_STORAGE_KEYS.CPRRange,            cprRange);
            GM_setValue(GM_STORAGE_KEYS.OC_NOT_DO,           ocNotDo);
            GM_setValue(GM_STORAGE_KEYS.RESTRICTION_OC_LIST, restrictionOcList);
            GM_setValue(GM_STORAGE_KEYS.MANAGER_CARE,        managerCare);
            GM_setValue(GM_STORAGE_KEYS.LAST_UPDATE,         Date.now());
            if (pluginInfo) GM_setValue(GM_STORAGE_KEYS.PLUGIN_INFO, pluginInfo);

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
      RESTRICTION_OC_LIST = new Set(DEFAULT_RESTRICTION_OC_LIST);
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

     if(isLocal){
     return false;
     }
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

    // isLocal 模式：强制使用本地硬编码数据，跳过GM存储和网络请求
    if (isLocal) {
      OC_NOT_DO           = new Set(DEFAULT_OC_NOT_DO);
      RESTRICTION_OC_LIST = new Set(DEFAULT_RESTRICTION_OC_LIST);
      MANAGER_CARE        = new Set(DEFAULT_MANAGER_CARE);
      INFLUENCE           = DEFAULT_INFLUENCE;
      CPRRange            = DEFAULT_CPRRange;
      showSuccessMessage(false);
      return;
    }

    if (shouldRefreshData()) {
      showLoadingMessage();
      fetchAllDataFromJSON()
        .then(() => {
          showSuccessMessage(true);
          loadDataFromStorage();
          requestAnimationFrame(() => applyOverlays());
          showAnnouncement();
        })
        .catch((error) => {
          showErrorMessage(error.message);
        });
    } else {
      showSuccessMessage(true);
      showAnnouncement();
    }
  }

  // ==================== 辅助工具函数 ====================

  function findMatchingCrimeName(inputName, dataSource) {
    const source = dataSource || INFLUENCE;
    const possibleMatches = Object.keys(source).filter((key) =>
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

    // lv7/lv8 无CPR数据 → 不参与
    const levelVal   = card ? card.querySelector(".levelValue___r5hps") : null;
    const crimeLevel = levelVal ? parseInt(levelVal.textContent.trim(), 10) : 0;
    if (crimeLevel >= 7 && !findMatchingCrimeName(crimeName, CPRRange)) return "不参与";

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

        if (playerCPR < greenMin) {
          cprHint = "CPR过低";
        } else if (playerCPR > greenMax) {
          cprHint = "CPR过高";
        } else if (greenMin <= greenMax && playerCPR >= greenMin && playerCPR <= greenMax) {
          // 在绿色范围内，再看是否也在黄色范围（黄色优先，但提示仍为合适）
          const inYellow = yellowMin <= yellowMax && playerCPR >= yellowMin && playerCPR <= yellowMax;
          cprHint = inYellow ? "CPR一般" : "CPR合适";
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

    // lv7/lv8 无CPR数据 → 不做
    const levelVal   = card ? card.querySelector(".levelValue___r5hps") : null;
    const crimeLevel = levelVal ? parseInt(levelVal.textContent.trim(), 10) : 0;
    if (crimeLevel >= 7 && !findMatchingCrimeName(crimeName, CPRRange)) {
      return { text: "这个OC不做", title: "高等级OC无CPR配置，不参与", bgColor: COLORS.SPECIAL };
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
    // 상태와 타이머는 statusColor()가 설정한 색상을 유지, 이름/레벨만 통일
    o.nameEl.style.backgroundColor   = COLOR_CRIME_NAME_BG;
    o.nameEl.style.color             = COLOR_CRIME_NAME_TEXT;
    o.levelEl.style.backgroundColor  = COLOR_CRIME_NAME_BG;
    o.levelEl.style.color            = COLOR_CRIME_NAME_TEXT;
  }

  function getDisableInfo(isSpecial, cprStatus, playerCPR, cprRange) {
    if (isSpecial) return { shouldDisable: true, disableReason: "特殊OC，不参与" };

    if (cprStatus === "red") return { shouldDisable: true, disableReason: "CPR不合适" };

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
    if (status === "active")             return COLORS.STATUS.active;
    if (status === "paused")             return COLORS.STATUS.paused;
    if (status === "recruiting")         return COLORS.STATUS.recruiting;
    if (status === "expiring")           return COLORS.STATUS.expiring;
    if (status === "member unavailable") return COLORS.STATUS.memberUnavailable;
    return COLORS.STATUS.unknown;
  }

  // ==================== 核心功能函数 ====================

  /**
   * 对卡片内岗位排序：已有人的岗位保持原位，空位按 INFLUENCE 权重从高到低排列
   */
  function sortSlotsInCard(card) {
    const notOpening = card.querySelector(".notOpening____hcIm");
    if (!notOpening) return;

    const crimeName = card.querySelector(".panelTitle____Ko9_")?.textContent.trim() || "";
    const before = Array.from(notOpening.children);
    const slots = before.slice();

    // CPR状态映射到排序优先级：green=0, yellow=1, red/null=2
    const cprPriority = (status) => {
      if (status === "green")  return 0;
      if (status === "yellow") return 1;
      return 2;
    };

    slots.sort((a, b) => {
      const aIsValid = !!a.querySelector(".slotBody___qy1ah.validSlot___Qgbiv");
      const bIsValid = !!b.querySelector(".slotBody___qy1ah.validSlot___Qgbiv");

      // 已有人的岗位置前，保持原相对顺序
      if (aIsValid && !bIsValid) return -1;
      if (!aIsValid && bIsValid) return  1;
      if (aIsValid && bIsValid)  return  0;

      // 空位：先按CPR状态分组（绿→黄→红/null），同组内按规则排序
      const jobA = a.querySelector(".title___d55Wy")?.textContent.trim() || "";
      const jobB = b.querySelector(".title___d55Wy")?.textContent.trim() || "";

      const cprStatusA = checkCPRRangeStatus(card, crimeName, jobA);
      const cprStatusB = checkCPRRangeStatus(card, crimeName, jobB);
      const cprA = cprPriority(cprStatusA);
      const cprB = cprPriority(cprStatusB);
      if (cprA !== cprB) return cprA - cprB;

      const infA = getInfluence(crimeName, jobA) ?? -Infinity;
      const infB = getInfluence(crimeName, jobB) ?? -Infinity;

      // null 状态（无CPRRange数据，即1-4级OC）：按成功率决定排序方向
      if (cprStatusA === null && cprStatusB === null) {
        const playerCprA = getPlayerCPR(card, jobA) ?? 0;
        const playerCprB = getPlayerCPR(card, jobB) ?? 0;
        const aFit = playerCprA >= 60;
        const bFit = playerCprB >= 60;
        // 适合的排前面，不适合的排后面
        if (aFit && !bFit) return -1;
        if (!aFit && bFit) return  1;
        // 同为适合：权重从高到低
        if (aFit && bFit) return infB - infA;
        // 同为不适合：权重从低到高（占影响小的位置）
        return infA - infB;
      }

      // 有CPRRange数据的：同组内按权重降序
      return infB - infA;
    });

    // 顺序没变就不动 DOM。每秒都重新 appendChild 会把岗位节点拆了再装，Torn 的"View Profile / Remove from Role"弹窗一碰就消失
    if (slots.every((slot, i) => slot === before[i])) return;
    slots.forEach((slot) => notOpening.appendChild(slot));
  }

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
      // 不显示数字，只保留颜色圆点

      const cprStatus = checkCPRRangeStatus(card, crimeName, jobName);
      let bgColor = COLORS.CPR.default;
      if (cprStatus === "yellow") bgColor = COLORS.CPR.yellow;
      else if (cprStatus === "green") bgColor = COLORS.CPR.green;
      else if (cprStatus === "red")   bgColor = COLORS.CPR.red;

      Object.assign(badge.style, {
        position: "absolute", right: "-4px", bottom: "-4px", zIndex: "5",
        width: "10px", height: "10px", lineHeight: "1",
        background: bgColor, borderRadius: "999px",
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

    // 展开按钮：点击后显示/隐藏原始描述内容
    const toggleBtn = document.createElement("button");
    toggleBtn.textContent = "📖 任务描述";
    Object.assign(toggleBtn.style, {
      padding: "3px 8px", borderRadius: "4px",
      border: "1px solid rgba(255,255,255,0.5)",
      background: "rgba(70,130,180,0.8)", color: "#fff",
      fontSize: "11px", fontWeight: "600",
      cursor: "pointer", flexShrink: "0",
      pointerEvents: "auto",
      letterSpacing: "0.3px",
    });
    toggleBtn.addEventListener("click", () => {
      const card = scenario.closest("[data-oc-id]");
      if (!card) return;

      // 已存在则移除（收起）
      const existingDesc = card.nextElementSibling?.dataset?.ocDesc;
      if (existingDesc) {
        card.nextElementSibling.remove();
        toggleBtn.textContent = "📖 任务描述";
        return;
      }

      // 从原始子元素提取纯文字描述
      const originalChildren = Array.from(scenario.children).filter(
        (el) => !el.dataset.ocOverlay
      );
      const descText = originalChildren.map((el) => el.innerText || el.textContent).join("\n").trim();
      if (!descText) return;

      // 插入到卡片下方
      const descDiv = document.createElement("div");
      descDiv.dataset.ocDesc = "1";
      Object.assign(descDiv.style, {
        padding: "10px 14px",
        background: "rgba(0,0,0,0.75)",
        color: "#ccc",
        fontSize: "13px",
        lineHeight: "1.7",
        borderRadius: "0 0 6px 6px",
        marginTop: "-4px",
      });
      descDiv.textContent = descText;
      card.parentNode.insertBefore(descDiv, card.nextSibling);
      toggleBtn.textContent = "收起";
    });
    secondGroup.append(nameEl, levelEl, toggleBtn);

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
        sortSlotsInCard(card);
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
    const levelVal  = card.querySelector(".levelValue___r5hps");
    const crimeLevel= levelVal ? parseInt(levelVal.textContent.trim(), 10) : 0;
    const isSpecial = OC_NOT_DO.has(crimeName) || (crimeLevel >= 7 && !findMatchingCrimeName(crimeName, CPRRange));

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
    const before = cards.slice();

    // 获取当前玩家ID，用于判断是否已加入某OC
    let myId = null;
    const tornUserEl = document.getElementById("torn-user");
    if (tornUserEl && tornUserEl.value) {
      try { myId = JSON.parse(tornUserEl.value).id; } catch (e) {}
    }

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
      const levelVal  = card.querySelector(".levelValue___r5hps");
      const crimeLevel= levelVal ? parseInt(levelVal.textContent.trim(), 10) : 0;

      // 我已加入的OC → 最高优先级置顶
      if (myId && card.querySelector(`a[href*="/profiles.php?XID=${myId}"]`)) return -1;

      if (hasInvalidPlanningSlots(card)) return 0;
      if (hasManagerCareLowCPR(card))    return 0;
      if (OC_NOT_DO.has(crimeName))      return 4;

      // lv7/lv8 且该OC在CPRRange中无数据 → 置底（不推荐）
      if (crimeLevel >= 7 && !findMatchingCrimeName(crimeName, CPRRange)) return 4;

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

    // 顺序没变就不动 DOM，原因同 sortSlotsInCard
    if (cards.every((card, i) => card === before[i])) return;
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
        sortSlotsInCard(c);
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
      sortSlotsInCard(card);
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
