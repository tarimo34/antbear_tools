/* ============================================================
   kintone機能拡張 かんたんコスパ診断
   app.js — v4: デザイン改善 全23項目対応
   ============================================================ */
(function () {
  "use strict";

  /* ========================================
     0. 定数
     ======================================== */
  var MONTHS_PER_YEAR = 12;
  var HOURS_PER_PERSON_DAY = 8;
  var HOURS_PER_PERSON_MONTH = 160;
  var DEFAULT_WORK_DAYS = 20;
  var MAX_BREAKEVEN_MONTHS = 120;

  /* ========================================
     1. モード定義
     ======================================== */
  var MODES = {
    simple: {
      label: "現場向け",
      description: "作業時間がどれだけ減るかを中心に表示します。",
    },
    detail: {
      label: "決裁者向け",
      description: "費用対効果・投資回収期間など、導入判断に必要な指標を表示します。",
    },
  };

  /* ========================================
     1b. サンプルプリセット定義
     ======================================== */
  var PRESETS = {
    standard: {
      label: "サンプルデータ",
      items: [
        { name: "kintone帳票プラグイン", taskDesc: "見積書・請求書の作成と印刷", costType: "monthly", cost: 5500, initialCost: 0, savedMinutes: 3, timesPerDay: 20, freqType: "daily", people: 5, dailySavedMin: 60 },
      ]
    }
  };

  /* ========================================
     2. 状態
     ======================================== */
  var currentMode = "simple";
  var currentResultView = "staff"; // "staff" or "exec"
  var itemCount = 0;
  var lineChart = null;
  var barChart = null;
  var lastResults = null;
  var lastSummary = null;
  var lastYears = null;
  var lastItemsRaw = null;
  var autoCalcEnabled = false;
  var debounceTimer = null;

  /* ========================================
     3. DOM参照
     ======================================== */
  var $ = function (id) { return document.getElementById(id); };
  var $hourlyRate = $("hourlyRate"), $workDays = $("workDays"), $period = $("period");
  var $itemList = $("itemList"), $addItemBtn = $("addItemBtn"), $calcBtn = $("calcBtn");
  var $resultArea = $("resultArea");
  var $downloadModeNote = $("downloadModeNote"), $modeDescription = $("modeDescription");
  var $pdfBtn = $("pdfBtn"), $csvBtn = $("csvBtn"), $txtBtn = $("txtBtn"), $mdBtn = $("mdBtn");
  var $modeTabs = $("modeTabs");
  var $modal = $("itemDetailModal"), $modalBody = $("itemDetailBody");
  var $zeroState = $("zeroState");
  var $progressStepper = $("progressStepper");
  var $guideModal = $("guideModal");
  // 結果タブ
  var $resultTabs = $("resultTabs");
  var $resultViewStaff = $("resultViewStaff"), $resultViewExec = $("resultViewExec");
  var $staffKpiCards = $("staffKpiCards"), $execKpiCards = $("execKpiCards");
  var $staffResultTitle = $("staffResultTitle"), $execResultTitle = $("execResultTitle");
  var $staffFormulaPanel = $("staffFormulaPanel");
  var $execBasisPanel = $("execBasisPanel"), $execCostPanel = $("execCostPanel"), $execSimPanel = $("execSimPanel");
  var $staffDetailThead = $("staffDetailThead"), $staffDetailTbody = document.querySelector("#staffDetailTable tbody");
  var $execDetailThead = $("execDetailThead"), $execDetailTbody = document.querySelector("#execDetailTable tbody");
  var $staffOpportunityLoss = $("staffOpportunityLoss"), $execOpportunityLoss = $("execOpportunityLoss");

  /* ========================================
     4. フォーマッタ
     ======================================== */
  function fmtYen(n) { return "¥" + Math.round(n).toLocaleString("ja-JP"); }
  function fmtYenFriendly(n) {
    return Math.round(n).toLocaleString("ja-JP") + "円";
  }
  function fmtTime(h) {
    if (h >= 1) return h.toFixed(1).replace(/\.0$/, "") + "時間";
    return Math.round(h * 60) + "分";
  }
  function fmtBreakeven(m) {
    if (m === null) return "—（" + MAX_BREAKEVEN_MONTHS + "ヶ月以内に回収できません）";
    if (m <= 1) return "1ヶ月以内";
    return m + "ヶ月";
  }
  function costTypeLabel(t) { return { onetime: "買い切り", monthly: "月額", yearly: "年額" }[t] || t; }
  function nowStr() {
    var d = new Date();
    return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate() + " " + ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2);
  }
  function esc(s) { var d = document.createElement("div"); d.appendChild(document.createTextNode(s)); return d.innerHTML; }
  function clamp0(v) { var n = parseFloat(v); return (isNaN(n) || n < 0) ? 0 : n; }
  function fmtPersonDay(hours) { return (hours / HOURS_PER_PERSON_DAY).toFixed(1).replace(/\.0$/, ""); }
  function fmtPersonMonth(hours) { return (hours / HOURS_PER_PERSON_MONTH).toFixed(2).replace(/0$/, "").replace(/\.$/, ""); }
  function fmtManYen(n) { var m = Math.round(Math.abs(n) / 10000); return "約" + m.toLocaleString("ja-JP") + "万円"; }

  /* ========================================
     5. モード切替
     ======================================== */
  function setMode(mode) {
    currentMode = mode;
    $modeTabs.querySelectorAll(".mode-tab").forEach(function (t) {
      var isActive = t.dataset.mode === mode;
      t.classList.toggle("is-active", isActive);
      t.setAttribute("aria-selected", isActive ? "true" : "false");
    });
    $modeDescription.textContent = MODES[mode].description;
    // 入力モード → 結果ビューのデフォルト連動（結果未表示時のみ）
    if (!lastResults) {
      currentResultView = mode === "simple" ? "staff" : "exec";
    }
  }

  /* --- 結果ビュー切替 --- */
  function switchResultView(view) {
    currentResultView = view;
    // タブUI更新
    if ($resultTabs) {
      $resultTabs.querySelectorAll(".result-toggle__btn").forEach(function (t) {
        var isActive = t.dataset.view === view;
        t.classList.toggle("is-active", isActive);
        t.setAttribute("aria-selected", isActive ? "true" : "false");
      });
    }
    // ビュー表示切替
    if ($resultViewStaff) $resultViewStaff.style.display = view === "staff" ? "block" : "none";
    if ($resultViewExec) $resultViewExec.style.display = view === "exec" ? "block" : "none";
    // URLクエリ更新
    var url = new URL(window.location);
    url.searchParams.set("view", view);
    history.replaceState(null, "", url);
    // ダウンロードモードノート更新
    var viewLabel = view === "staff" ? "現場向け" : "決裁者向け";
    if ($downloadModeNote) $downloadModeNote.textContent = "現在のビュー: " + viewLabel + " ─ ダウンロード内容にビューが反映されます";
  }

  /* ========================================
     5b. ゼロステート管理
     ======================================== */
  function updateZeroState() {
    var hasItems = $itemList.querySelectorAll(".item-card").length > 0;
    if ($zeroState) {
      $zeroState.style.display = hasItems ? "none" : "block";
    }
  }

  /* ========================================
     5c. プログレスステッパー
     ======================================== */
  function updateStepper(activeStep) {
    if (!$progressStepper) return;
    var steps = $progressStepper.querySelectorAll(".progress-stepper__step");
    var connectors = $progressStepper.querySelectorAll(".progress-stepper__connector");
    steps.forEach(function (step, i) {
      var stepNum = parseInt(step.dataset.step);
      step.classList.remove("is-active", "is-done");
      if (stepNum < activeStep) step.classList.add("is-done");
      else if (stepNum === activeStep) step.classList.add("is-active");
    });
    connectors.forEach(function (conn, i) {
      conn.classList.toggle("is-done", i + 1 < activeStep);
    });
  }

  /* ========================================
     5d. 横スクロールヒント
     ======================================== */
  function checkScrollHint() {
    [["staffTableWrap", "staffScrollHint"], ["execTableWrap", "execScrollHint"]].forEach(function (pair) {
      var tableWrap = document.getElementById(pair[0]);
      var scrollHint = document.getElementById(pair[1]);
      if (!tableWrap || !scrollHint) return;
      scrollHint.classList.toggle("is-visible", tableWrap.scrollWidth > tableWrap.clientWidth + 10);
    });
  }

  /* ========================================
     6. 明細カード
     ======================================== */
  function addItem(preset) {
    itemCount++;
    var id = itemCount;
    var p = preset || {};
    var dailySavedMin = p.dailySavedMin != null ? p.dailySavedMin : ((p.savedMinutes || 5) * (p.timesPerDay || 10));
    var card = document.createElement("div");
    card.className = "item-card";
    card.dataset.id = id;
    card.innerHTML =
      '<div class="item-card__header"><span class="item-card__number">項目 ' + id + '</span><button type="button" class="item-card__remove" title="削除" aria-label="項目' + id + 'を削除">&times;</button></div>' +
      '<div class="item-card__simple">' +
        '<div class="form-group form-group--wide"><label>プラグイン名<span class="required-badge">必須</span></label><input type="text" data-field="s-name" placeholder="例：kintone帳票プラグイン" value="' + esc(p.name || "") + '" list="pluginCategories"></div>' +
        '<div class="form-group form-group--wide"><label>現在行っている業務内容(プラグイン/連携サービスなどで効率化をはかりたい業務)</label><input type="text" data-field="s-taskDesc" placeholder="例：見積書・請求書の作成と印刷" value="' + esc(p.taskDesc || "") + '"></div>' +
        '<div class="form-group"><label>月額費用</label><div class="input-unit"><input type="number" data-field="s-cost" value="' + (p.cost || 0) + '" min="0"><span>円</span></div></div>' +
        '<div class="form-group"><label>1日の削減時間<button type="button" class="help-tip" aria-label="削減時間のヘルプ" data-tooltip="そのプラグインを導入することで、1人ぁ1日あたり何分削減できるかの目安です。「削減時間の目安を見る」ボタンも参考にしてください。">?</button></label><div class="input-unit"><input type="number" data-field="s-dailySavedMin" value="' + dailySavedMin + '" min="0" step="1"><span>分</span></div></div>' +
        '<div class="form-group"><label>対象人数</label><div class="input-unit"><input type="number" data-field="s-people" value="' + (p.people || 5) + '" min="1"><span>人</span></div></div>' +
        '<div class="item-card__preview" data-preview="true">月間削減効果: <span class="item-card__preview-value" data-preview-value>-</span></div>' +
        '<button type="button" class="item-card__toggle" data-action="expand">&#9660; もっと正確に入力する</button>' +
      '</div>' +
      '<div class="item-card__detail">' +
        '<div class="item-card__grid">' +
          '<div class="form-group form-group--wide"><label>プラグイン名<span class="required-badge">必須</span></label><input type="text" data-field="name" placeholder="例：kintone帳票プラグイン" value="' + esc(p.name || "") + '" list="pluginCategories"></div>' +
          '<div class="form-group form-group--wide"><label>現在行っている業務内容(プラグイン/連携サービスなどで効率化をはかりたい業務)</label><input type="text" data-field="taskDesc" placeholder="例：見積書・請求書の作成と印刷" value="' + esc(p.taskDesc || "") + '"></div>' +
          '<div class="item-card__group-label">コスト</div>' +
          '<div class="form-group"><label>費用タイプ</label><select data-field="costType"><option value="monthly"' + (p.costType === "monthly" || !p.costType ? " selected" : "") + '>月額</option><option value="yearly"' + (p.costType === "yearly" ? " selected" : "") + '>年額</option><option value="onetime"' + (p.costType === "onetime" ? " selected" : "") + '>買い切り</option></select></div>' +
          '<div class="form-group"><label>金額</label><div class="input-unit"><input type="number" data-field="cost" value="' + (p.cost || 0) + '" min="0"><span>円</span></div></div>' +
          '<div class="form-group"><label>初期費用</label><div class="input-unit"><input type="number" data-field="initialCost" value="' + (p.initialCost || 0) + '" min="0"><span>円</span></div></div>' +
          '<div class="item-card__group-label">効果</div>' +
          '<div class="form-group"><label>1回あたりの削減時間<button type="button" class="help-tip" aria-label="削減時間のヘルプ" data-tooltip="その作業を1回行うごとに省ける時間（分）です。手作業とプラグイン利用時の差を入力してください。">?</button></label><div class="input-unit"><input type="number" data-field="savedMinutes" value="' + (p.savedMinutes || 5) + '" min="0" step="0.5"><span>分</span></div></div>' +
          '<div class="form-group"><label>発生頻度（1人あたり）</label><div class="input-unit"><input type="number" data-field="timesPerDay" value="' + (p.timesPerDay || 10) + '" min="0"><span>回</span><select data-field="freqType"><option value="daily"' + (p.freqType === "daily" || !p.freqType ? " selected" : "") + '>/日</option><option value="monthly"' + (p.freqType === "monthly" ? " selected" : "") + '>/月</option><option value="yearly"' + (p.freqType === "yearly" ? " selected" : "") + '>/年</option></select></div></div>' +
          '<div class="form-group"><label>対象人数</label><div class="input-unit"><input type="number" data-field="people" value="' + (p.people || 5) + '" min="1"><span>人</span></div></div>' +
        '</div>' +
        '<button type="button" class="item-card__toggle" data-action="collapse">&#9650; かんたん入力に戻す</button>' +
      '</div>';
    $itemList.appendChild(card);
    card.querySelector(".item-card__remove").addEventListener("click", function () { card.remove(); renumberCards(); updateZeroState(); scheduleAutoCalc(); });

    card.querySelectorAll(".item-card__toggle").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (btn.dataset.action === "expand") {
          syncSimpleToDetail(card);
          card.classList.add("is-detail");
        } else {
          syncDetailToSimple(card);
          card.classList.remove("is-detail");
        }
        scheduleAutoCalc();
      });
    });

    if (p._forceDetail) {
      card.classList.add("is-detail");
    }

    updateZeroState();
    updateMiniPreview(card);

    // ミニプレビュー: input変更時に更新
    card.addEventListener("input", function () {
      updateMiniPreview(card);
    });
  }

  /* --- ミニプレビュー更新 --- */
  function updateMiniPreview(card) {
    var previewEl = card.querySelector("[data-preview-value]");
    if (!previewEl) return;
    var isDetail = card.classList.contains("is-detail");
    var monthlyMin, people;
    if (isDetail) {
      var savedMin = clamp0(card.querySelector('[data-field="savedMinutes"]').value);
      var times = clamp0(card.querySelector('[data-field="timesPerDay"]').value);
      var ft = card.querySelector('[data-field="freqType"]');
      var freqT = ft ? ft.value : "daily";
      people = clamp0(card.querySelector('[data-field="people"]').value) || 1;
      var workDays = clamp0($workDays.value) || DEFAULT_WORK_DAYS;
      var timesPerMonth;
      switch (freqT) {
        case "monthly": timesPerMonth = times; break;
        case "yearly":  timesPerMonth = times / MONTHS_PER_YEAR; break;
        default:        timesPerMonth = times * workDays; break;
      }
      monthlyMin = savedMin * timesPerMonth * people;
    } else {
      var dailyMin = clamp0(card.querySelector('[data-field="s-dailySavedMin"]').value);
      people = clamp0(card.querySelector('[data-field="s-people"]').value) || 1;
      var workDays = clamp0($workDays.value) || DEFAULT_WORK_DAYS;
      monthlyMin = dailyMin * people * workDays;
    }
    var monthlyHours = monthlyMin / 60;
    var hourlyRate = clamp0($hourlyRate.value);
    var monthlySaving = monthlyHours * hourlyRate;
    previewEl.textContent = "約" + fmtTime(monthlyHours) + " / " + fmtYenFriendly(monthlySaving);
  }

  /* --- 簡易→詳細 値同期 --- */
  function syncSimpleToDetail(card) {
    function sf(n) { return card.querySelector('[data-field="s-' + n + '"]'); }
    function df(n) { return card.querySelector('[data-field="' + n + '"]'); }
    df("name").value = sf("name").value;
    df("taskDesc").value = sf("taskDesc").value;
    df("cost").value = sf("cost").value;
    // 退避した詳細設定があれば復元、なければデフォルト
    df("costType").value = card.dataset.savedCostType || "monthly";
    df("initialCost").value = card.dataset.savedInitialCost || 0;
    df("freqType").value = card.dataset.savedFreqType || "daily";
    // 退避した詳細値があれば復元、なければかんたん入力から変換
    if (card.dataset.savedSavedMinutes != null && card.dataset.savedTimesPerDay != null) {
      df("savedMinutes").value = card.dataset.savedSavedMinutes;
      df("timesPerDay").value = card.dataset.savedTimesPerDay;
    } else {
      df("savedMinutes").value = sf("dailySavedMin").value;
      df("timesPerDay").value = 1;
    }
    df("people").value = sf("people").value;
  }

  /* --- 詳細→簡易 値同期 --- */
  function syncDetailToSimple(card) {
    function sf(n) { return card.querySelector('[data-field="s-' + n + '"]'); }
    function df(n) { return card.querySelector('[data-field="' + n + '"]'); }
    // 詳細固有の設定を data-* に退避
    card.dataset.savedCostType = df("costType").value;
    card.dataset.savedInitialCost = df("initialCost").value;
    card.dataset.savedFreqType = df("freqType").value;
    card.dataset.savedSavedMinutes = df("savedMinutes").value;
    card.dataset.savedTimesPerDay = df("timesPerDay").value;
    sf("name").value = df("name").value;
    sf("taskDesc").value = df("taskDesc").value;
    sf("cost").value = df("cost").value;
    var savedMin = clamp0(df("savedMinutes").value);
    var times = clamp0(df("timesPerDay").value);
    var ft = df("freqType"); var freqT = ft ? ft.value : "daily";
    var workDays = clamp0($workDays.value) || DEFAULT_WORK_DAYS;
    var dailyMin;
    switch (freqT) {
      case "monthly": dailyMin = (savedMin * times) / workDays; break;
      case "yearly":  dailyMin = (savedMin * times) / (workDays * MONTHS_PER_YEAR); break;
      default:        dailyMin = savedMin * times; break;
    }
    sf("dailySavedMin").value = Math.round(dailyMin * 10) / 10;
    sf("people").value = df("people").value;
  }

  function renumberCards() {
    $itemList.querySelectorAll(".item-card").forEach(function (c, i) { c.querySelector(".item-card__number").textContent = "項目 " + (i + 1); });
  }

  function getItemData(card) {
    var isDetail = card.classList.contains("is-detail");
    if (isDetail) {
      function df(n) { return card.querySelector('[data-field="' + n + '"]'); }
      return {
        name: df("name").value || "プラグイン名なし", taskDesc: df("taskDesc").value || "",
        costType: df("costType").value,
        cost: clamp0(df("cost").value), initialCost: clamp0(df("initialCost").value),
        savedMinutes: clamp0(df("savedMinutes").value), timesPerDay: clamp0(df("timesPerDay").value),
        freqType: df("freqType").value || "daily",
        people: clamp0(df("people").value) || 1,
      };
    } else {
      function sf(n) { return card.querySelector('[data-field="s-' + n + '"]'); }
      return {
        name: sf("name").value || "プラグイン名なし", taskDesc: sf("taskDesc").value || "",
        costType: "monthly",
        cost: clamp0(sf("cost").value), initialCost: 0,
        savedMinutes: clamp0(sf("dailySavedMin").value), timesPerDay: 1,
        freqType: "daily",
        people: clamp0(sf("people").value) || 1,
      };
    }
  }

  function loadPreset(presetKey) {
    var preset = PRESETS[presetKey];
    if (!preset) return;
    $itemList.innerHTML = "";
    itemCount = 0;
    preset.items.forEach(function (item) { addItem(item); });
    updateZeroState();
    scheduleAutoCalc();
  }

  function loadSampleData() {
    loadPreset("standard");
  }

  /* ========================================
     7. 計算ロジック
     ======================================== */
  function freqLabel(ft) { return { daily: "/日", monthly: "/月", yearly: "/年" }[ft] || "/日"; }

  function calcItem(item, hourlyRate, workDays, years) {
    // freqType に応じて月間の発生回数を算出
    var timesPerMonth;
    switch (item.freqType) {
      case "monthly": timesPerMonth = item.timesPerDay; break;
      case "yearly":  timesPerMonth = item.timesPerDay / MONTHS_PER_YEAR; break;
      default:        timesPerMonth = item.timesPerDay * workDays; break; // daily
    }
    var monthlySavedHours = (item.savedMinutes * timesPerMonth * item.people) / 60;
    var monthlySaving = monthlySavedHours * hourlyRate;
    var totalSaving = monthlySaving * MONTHS_PER_YEAR * years;
    var dailySavedMin = item.freqType === "daily" ? item.savedMinutes * item.timesPerDay * item.people : Math.round(monthlySavedHours * 60 / workDays);
    var periodSavedHours = monthlySavedHours * MONTHS_PER_YEAR * years;
    var totalCost;
    switch (item.costType) {
      case "onetime": totalCost = item.cost + item.initialCost; break;
      case "monthly": totalCost = item.cost * MONTHS_PER_YEAR * years + item.initialCost; break;
      case "yearly":  totalCost = item.cost * years + item.initialCost; break;
      default:        totalCost = item.cost + item.initialCost;
    }
    var monthlyCost;
    switch (item.costType) {
      case "onetime": monthlyCost = 0; break;
      case "monthly": monthlyCost = item.cost; break;
      case "yearly":  monthlyCost = item.cost / MONTHS_PER_YEAR; break;
      default:        monthlyCost = 0;
    }
    return { name: item.name, costType: item.costType, monthlySavedHours: monthlySavedHours, dailySavedMin: dailySavedMin, periodSavedHours: periodSavedHours, monthlySaving: monthlySaving, totalSaving: totalSaving, totalCost: totalCost, monthlyCost: monthlyCost, initialCost: item.initialCost, onetimeCost: item.costType === "onetime" ? item.cost : 0, profit: totalSaving - totalCost };
  }

  function calcBreakeven(results) {
    var totalMonthlySav = 0, totalMonthlyCst = 0, totalInitial = 0;
    results.forEach(function (r) { totalMonthlySav += r.monthlySaving; totalMonthlyCst += r.monthlyCost; totalInitial += r.initialCost + r.onetimeCost; });
    var net = totalMonthlySav - totalMonthlyCst;
    if (net <= 0) return null;
    var cumulative = -totalInitial + net;
    if (cumulative >= 0) return 1;
    for (var m = 2; m <= MAX_BREAKEVEN_MONTHS; m++) { cumulative += net; if (cumulative >= 0) return m; }
    return null;
  }

  function buildSummaryData(results, years) {
    var totalSav = 0, totalCst = 0, totalMonthlySavedH = 0, totalDailySavedM = 0, totalPeriodSavedH = 0, totalMonthlySav = 0, totalMonthlyCst = 0;
    results.forEach(function (r) { totalSav += r.totalSaving; totalCst += r.totalCost; totalMonthlySavedH += r.monthlySavedHours; totalDailySavedM += r.dailySavedMin; totalPeriodSavedH += r.periodSavedHours; totalMonthlySav += r.monthlySaving; totalMonthlyCst += r.monthlyCost; });
    var profit = totalSav - totalCst, multiple = totalCst > 0 ? totalSav / totalCst : 0;
    var monthlyNet = totalMonthlySav - totalMonthlyCst;
    return { years: years, totalSaving: totalSav, totalCost: totalCst, profit: profit, multiple: multiple, breakevenMonth: calcBreakeven(results), totalMonthlySavedHours: totalMonthlySavedH, totalDailySavedMin: totalDailySavedM, totalPeriodSavedHours: totalPeriodSavedH, totalMonthlySaving: totalMonthlySav, totalMonthlyCost: totalMonthlyCst, monthlyNet: monthlyNet, annualNet: monthlyNet * MONTHS_PER_YEAR };
  }

  function buildCumulativeData(results, years) {
    var months = years * MONTHS_PER_YEAR, totalMonthlySav = 0, totalMonthlyCst = 0, totalInitial = 0;
    results.forEach(function (r) { totalMonthlySav += r.monthlySaving; totalMonthlyCst += r.monthlyCost; totalInitial += r.initialCost + r.onetimeCost; });
    var labels = [], savArr = [], costArr = [], cumSaving = 0, cumCost = totalInitial;
    for (var m = 1; m <= months; m++) { labels.push(m + "ヶ月"); cumSaving += totalMonthlySav; cumCost += totalMonthlyCst; savArr.push(Math.round(cumSaving)); costArr.push(Math.round(cumCost)); }
    return { labels: labels, savings: savArr, costs: costArr };
  }

  /* --- dailyMin フォールバック計算 --- */
  function getDailySavedMin(sd, workDays) {
    return sd.totalDailySavedMin || Math.round(sd.totalMonthlySavedHours * 60 / (workDays || DEFAULT_WORK_DAYS));
  }

  /* --- 機会損失メッセージ生成 --- */
  function buildOpportunityLossText(sd, years, isStaff) {
    if (sd.profit <= 0) return '';
    if (isStaff) {
      var lossHours = sd.totalMonthlySavedHours * MONTHS_PER_YEAR * years;
      return '導入しない場合の機会損失：' + years + '年間で約' + Math.round(lossHours) + '時間';
    }
    return '導入しない場合の機会損失：' + years + '年間で' + fmtManYen(sd.profit);
  }

  /* --- クレジットテキスト --- */
  var CREDIT_TEXT = "kintone機能拡張 かんたんコスパ診断 by アントベアクリエイツ合同会社";

  /* ========================================
     8. 描画
     ======================================== */
  function renderAll(results, years) {
    var sd = buildSummaryData(results, years);
    lastSummary = sd;

    // 両ビューを描画
    renderStaffView(results, sd, years);
    renderExecView(results, sd, years);

    // ビュー切替を反映
    switchResultView(currentResultView);

    renderCharts(results, years);

    // ステッパー更新
    updateStepper(3);

    // 横スクロールヒント
    setTimeout(checkScrollHint, 100);
  }

  /* --- 現場向けビュー描画 --- */
  function renderStaffView(results, sd, years) {
    // ヘッダー
    if ($staffResultTitle) {
      $staffResultTitle.textContent = "毎月 " + sd.totalMonthlySavedHours.toFixed(1) + "時間 の作業削減が見込めます（試算）";
    }

    // 3 KPIカード
    var personDays = fmtPersonDay(sd.totalMonthlySavedHours);
    var personMonths = fmtPersonMonth(sd.totalMonthlySavedHours);
    var s = getCommonSettings();
    var dailyMin = getDailySavedMin(sd, s.workDays);
    if ($staffKpiCards) {
      $staffKpiCards.innerHTML =
        '<div class="kpi-card kpi-card--strong"><div class="kpi-card__label">月に減る作業時間</div><div class="kpi-card__value">' + sd.totalMonthlySavedHours.toFixed(1) + '<small>時間/月</small></div></div>' +
        '<div class="kpi-card"><div class="kpi-card__label">人換算</div><div class="kpi-card__value">' + personDays + '<small>人日/月</small></div><div class="kpi-card__sub">= ' + personMonths + '人月/月</div></div>' +
        '<div class="kpi-card"><div class="kpi-card__label">1日あたり</div><div class="kpi-card__value">' + dailyMin + '<small>分/日</small></div></div>';
    }

    // 機会損失メッセージ
    if ($staffOpportunityLoss) {
      $staffOpportunityLoss.innerHTML = buildOpportunityLossText(sd, years, true);
    }

    // 計算式アコーディオン
    if ($staffFormulaPanel) {
      renderStaffFormulas(results, sd, years);
    }

    // テーブル（現場向け: プラグイン名 / 月に減る時間 / 何が楽になるか）
    var headers = ["プラグイン名", "月に減る時間", "何が楽になるか", ""];
    if ($staffDetailThead) {
      var th = "<tr>";
      headers.forEach(function (h) { th += "<th>" + esc(h) + "</th>"; });
      $staffDetailThead.innerHTML = th + "</tr>";
    }
    if ($staffDetailTbody) {
      $staffDetailTbody.innerHTML = "";
      results.forEach(function (r, idx) {
        var raw = lastItemsRaw[idx];
        var row = document.createElement("tr");
        row.innerHTML = '<td>' + esc(r.name) + '</td><td>' + fmtTime(r.monthlySavedHours) + '</td><td>' + esc(raw.taskDesc || "—") + '</td><td><button class="btn--detail" data-idx="' + idx + '">内訳</button></td>';
        $staffDetailTbody.appendChild(row);
      });
    }
  }

  /* --- 決裁者向けビュー描画 --- */
  function renderExecView(results, sd, years) {
    var s = getCommonSettings();
    var totalMonthlySaving = sd.totalMonthlySaving;
    var totalMonthlyCost = sd.totalMonthlyCost;
    var monthlyNet = sd.monthlyNet;
    var isPositive = monthlyNet >= 0;

    // ヘッダー
    if ($execResultTitle) {
      var profitPositive = sd.profit >= 0;
      $execResultTitle.textContent = years + "年間で " + (profitPositive ? "" : "▲") + fmtYenFriendly(Math.abs(sd.profit)) + " の" + (profitPositive ? "投資効果" : "コスト超過") + "（試算）";
    }

    // 3 KPIカード
    var breakevenText = fmtBreakeven(sd.breakevenMonth);
    var breakevenStrong = sd.breakevenMonth !== null && sd.breakevenMonth <= 1;
    var breakevenOverPeriod = sd.breakevenMonth !== null && sd.breakevenMonth > years * MONTHS_PER_YEAR;
    var breakevenSub = breakevenStrong ? '<div class="kpi-card__sub">初月で回収見込み</div>' : breakevenOverPeriod ? '<div class="kpi-card__sub">※比較期間（' + years + '年）外</div>' : '';
    var netCls = isPositive ? ' kpi-card--highlight' : ' kpi-card--negative';
    var netSign = isPositive ? '+' : '';
    var profitCls = sd.profit >= 0 ? ' kpi-card--green' : ' kpi-card--negative';
    var profitSign = sd.profit >= 0 ? '+' : '';
    if ($execKpiCards) {
      $execKpiCards.innerHTML =
        '<div class="kpi-card' + netCls + '"><div class="kpi-card__label">月間の純効果</div><div class="kpi-card__value">' + netSign + fmtYenFriendly(monthlyNet) + '<small>/月</small></div><div class="kpi-card__sub">削減 ' + fmtYenFriendly(totalMonthlySaving) + ' − 費用 ' + fmtYenFriendly(totalMonthlyCost) + '<br>※初期費用・買い切り除く</div></div>' +
        '<div class="kpi-card' + (breakevenStrong ? ' kpi-card--strong' : ' kpi-card--highlight') + '"><div class="kpi-card__label">投資回収期間</div><div class="kpi-card__value">' + esc(breakevenText) + '</div>' + breakevenSub + '</div>' +
        '<div class="kpi-card' + profitCls + '"><div class="kpi-card__label">' + years + '年間の費用対効果</div><div class="kpi-card__value">' + profitSign + fmtYenFriendly(sd.profit) + '</div><div class="kpi-card__sub">削減見込 ' + fmtYen(sd.totalSaving) + ' − 導入費用 ' + fmtYen(sd.totalCost) + '</div></div>';
    }

    // 機会損失メッセージ
    if ($execOpportunityLoss) {
      $execOpportunityLoss.innerHTML = buildOpportunityLossText(sd, years, false);
    }

    // 計算の根拠
    if ($execBasisPanel) {
      var basisHtml = '<div class="accordion__panel-inner">';
      basisHtml += '<p style="font-size:.78rem;color:var(--text-sub);margin-bottom:8px;">月に減る時間: <strong>' + sd.totalMonthlySavedHours.toFixed(1) + '時間</strong></p>';
      basisHtml += '<p style="font-size:.78rem;color:var(--text-sub);margin-bottom:8px;">時給: <strong>' + fmtYen(s.hourlyRate) + '</strong></p>';
      basisHtml += '<p style="font-size:.78rem;color:var(--text-sub);margin-bottom:12px;">月削減額: <strong>' + fmtYenFriendly(totalMonthlySaving) + '</strong> = ' + sd.totalMonthlySavedHours.toFixed(1) + '時間 × ' + fmtYen(s.hourlyRate) + '</p>';
      basisHtml += '<div class="accordion" style="margin-top:8px;"><button type="button" class="accordion__trigger" aria-expanded="false">詳細な計算式を見る</button><div class="accordion__panel" role="region"><div class="accordion__panel-inner">';
      basisHtml += buildExecFormulaHtml(results, sd, years, s);
      basisHtml += '</div></div></div>';
      basisHtml += '</div>';
      $execBasisPanel.innerHTML = basisHtml;
      /* ネストアコーディオンはドキュメントレベル委任イベントで処理 */
    }

    // 費用内訳
    if ($execCostPanel) {
      var costHtml = '<div class="accordion__panel-inner">';
      costHtml += '<table class="mini-table"><tr><th>プラグイン名</th><th>費用タイプ</th><th>金額</th><th>初期費用</th><th>' + s.years + '年間の合計</th></tr>';
      results.forEach(function (r, i) {
        var raw = lastItemsRaw[i];
        costHtml += '<tr><td style="text-align:left;">' + esc(r.name) + '</td><td>' + costTypeLabel(r.costType) + '</td><td>' + fmtYen(raw.cost) + '</td><td>' + fmtYen(raw.initialCost) + '</td><td>' + fmtYen(r.totalCost) + '</td></tr>';
      });
      costHtml += '<tr style="font-weight:700;background:#f5f5f5;"><td style="text-align:left;">合計</td><td></td><td></td><td></td><td>' + fmtYen(sd.totalCost) + '</td></tr>';
      costHtml += '</table></div>';
      $execCostPanel.innerHTML = costHtml;
    }

    // 回収シミュレーション
    if ($execSimPanel) {
      var simMonthlySav = sd.totalMonthlySaving, simMonthlyCst = sd.totalMonthlyCost;
      var simInitial = 0;
      results.forEach(function (r) { simInitial += r.initialCost + r.onetimeCost; });
      var showMonths = Math.min(sd.breakevenMonth ? sd.breakevenMonth + 3 : MONTHS_PER_YEAR, years * MONTHS_PER_YEAR);
      showMonths = Math.max(showMonths, 6);
      var simHtml = '<div class="accordion__panel-inner">';
      simHtml += '<table class="mini-table"><tr><th>月</th><th>削減見込額（累積）</th><th>導入費用（累積）</th><th>差額</th></tr>';
      var cumSaving = 0, cumCost = simInitial, hitBreakeven = false;
      // 最初は3行のみ表示、残りはexpand
      var initialRows = 3;
      for (var m = 1; m <= showMonths; m++) {
        cumSaving += simMonthlySav; cumCost += simMonthlyCst;
        var diff = cumSaving - cumCost;
        var cls = diff >= 0 ? "positive" : "negative";
        var rowCls = (!hitBreakeven && diff >= 0) ? ' class="breakeven-row"' : '';
        if (diff >= 0) hitBreakeven = true;
        var hideStyle = m > initialRows ? ' style="display:none;" data-sim-expand' : '';
        simHtml += '<tr' + rowCls + hideStyle + '><td>' + m + '</td><td>' + fmtYen(cumSaving) + '</td><td>' + fmtYen(cumCost) + '</td><td class="' + cls + '">' + (diff >= 0 ? "+" : "") + fmtYen(diff) + '</td></tr>';
      }
      simHtml += '</table>';
      if (showMonths > initialRows) {
        simHtml += '<button type="button" class="btn--detail" id="simExpandBtn" style="margin-top:8px;">全 ' + showMonths + ' ヶ月を表示</button>';
      }
      simHtml += '</div>';
      $execSimPanel.innerHTML = simHtml;
      var simExpandBtn = $("simExpandBtn");
      if (simExpandBtn) {
        simExpandBtn.addEventListener("click", function () {
          $execSimPanel.querySelectorAll("[data-sim-expand]").forEach(function (row) { row.style.display = ""; });
          simExpandBtn.style.display = "none";
        });
      }
    }

    // テーブル（決裁者向け）
    var headers = ["プラグイン名", "月間の削減時間", "月間削減見込額", "期間削減見込額", "導入費用", "費用対効果(金額)", ""];
    if ($execDetailThead) {
      var th = "<tr>";
      headers.forEach(function (h) { th += "<th>" + esc(h) + "</th>"; });
      $execDetailThead.innerHTML = th + "</tr>";
    }
    if ($execDetailTbody) {
      $execDetailTbody.innerHTML = "";
      results.forEach(function (r, idx) {
        var dc = r.profit >= 0 ? "positive" : "negative";
        var row = document.createElement("tr");
        row.innerHTML = '<td>' + esc(r.name) + '</td><td>' + fmtTime(r.monthlySavedHours) + '</td><td>' + fmtYen(r.monthlySaving) + '/月</td><td>' + fmtYen(r.totalSaving) + '</td><td>' + fmtYen(r.totalCost) + '</td><td class="' + dc + '">' + (r.profit >= 0 ? "+" : "") + fmtYenFriendly(r.profit) + '</td><td><button class="btn--detail" data-idx="' + idx + '">内訳</button></td>';
        $execDetailTbody.appendChild(row);
      });
    }
  }

  /* --- 決裁者向け 詳細計算式HTML --- */
  function buildExecFormulaHtml(results, sd, years, s) {
    var totalMonthlySaving = sd.totalMonthlySaving;
    var html = '';
    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">1</span>月間の削減時間</div>';
    html += '<div class="formula-step__desc">各項目の発生頻度（日/月/年）に応じて月間の削減時間を算出</div>';
    html += '<div class="formula-step__calc">全項目合計: ' + fmtTime(sd.totalMonthlySavedHours) + '/月</div>';
    html += '<div class="formula-step__result">= 月に ' + sd.totalMonthlySavedHours.toFixed(1) + ' 時間の作業が減ります</div></div>';
    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">2</span>月間の削減見込額</div>';
    html += '<div class="formula-step__calc">' + sd.totalMonthlySavedHours.toFixed(1) + '時間 &times; ' + fmtYen(s.hourlyRate) + ' = ' + fmtYen(totalMonthlySaving) + '/月</div></div>';
    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">3</span>' + s.years + '年間の削減見込額</div>';
    html += '<div class="formula-step__calc">' + fmtYen(totalMonthlySaving) + ' &times; 12 &times; ' + s.years + ' = ' + fmtYen(sd.totalSaving) + '</div></div>';
    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">4</span>導入費用合計</div>';
    results.forEach(function (r, i) {
      var raw = lastItemsRaw[i];
      var costExpr = "";
      switch (r.costType) {
        case "onetime": costExpr = fmtYen(raw.cost) + "（買い切り）" + (raw.initialCost > 0 ? " + " + fmtYen(raw.initialCost) + "（初期費用）" : ""); break;
        case "monthly": costExpr = fmtYen(raw.cost) + "/月 &times; 12 &times; " + s.years + "年" + (raw.initialCost > 0 ? " + " + fmtYen(raw.initialCost) + "（初期費用）" : ""); break;
        case "yearly": costExpr = fmtYen(raw.cost) + "/年 &times; " + s.years + "年" + (raw.initialCost > 0 ? " + " + fmtYen(raw.initialCost) + "（初期費用）" : ""); break;
      }
      html += '<div class="formula-step__calc">' + esc(r.name) + ': ' + costExpr + ' = ' + fmtYen(r.totalCost) + '</div>';
    });
    html += '<div class="formula-step__result">合計 = ' + fmtYen(sd.totalCost) + '</div></div>';
    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">5</span>費用対効果(金額)</div>';
    html += '<div class="formula-step__calc">' + fmtYen(sd.totalSaving) + ' − ' + fmtYen(sd.totalCost) + ' = ' + fmtYen(sd.profit) + '</div>';
    html += '<div class="formula-step__result">= ' + (sd.profit >= 0 ? "+" : "") + fmtYenFriendly(sd.profit) + '</div>';
    html += '<div class="formula-step__note">※ 割引率は適用していません。名目値ベースの簡易計算です。</div></div>';
    if (sd.totalCost > 0) {
      var roi = Math.round((sd.totalSaving / sd.totalCost - 1) * 100);
      html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">6</span>ROI（参考）</div>';
      html += '<div class="formula-step__calc">(' + fmtYen(sd.totalSaving) + ' / ' + fmtYen(sd.totalCost) + ' - 1) &times; 100 = ' + roi + '%</div></div>';
    }
    return html;
  }

  /* --- 現場向け 計算式パネル --- */
  function renderStaffFormulas(results, sd, years) {
    var s = getCommonSettings();
    var totalMonthlySaving = sd.totalMonthlySaving;
    var html = '<div class="accordion__panel-inner">';
    /* 導入テキストは不要（ユーザー要望により削除） */
    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">1</span>月にラクになる時間</div>';
    html += '<div class="formula-step__desc">各項目の発生頻度（日/月/年）に応じて月間の削減時間を算出</div>';
    html += '<div class="formula-step__calc">全項目合計: ' + fmtTime(sd.totalMonthlySavedHours) + '/月</div>';
    html += '<div class="formula-step__result">= 月に ' + sd.totalMonthlySavedHours.toFixed(1) + ' 時間の作業が減ります</div></div>';
    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">2</span>人換算</div>';
    html += '<div class="formula-step__desc">時間 &divide; 8 = 人日、時間 &divide; 160 = 人月</div>';
    html += '<div class="formula-step__calc">' + sd.totalMonthlySavedHours.toFixed(1) + '時間 &divide; 8 = ' + fmtPersonDay(sd.totalMonthlySavedHours) + '人日/月</div>';
    html += '<div class="formula-step__calc">' + sd.totalMonthlySavedHours.toFixed(1) + '時間 &divide; 160 = ' + fmtPersonMonth(sd.totalMonthlySavedHours) + '人月/月</div></div>';
    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">3</span>月間削減見込額（目安）</div>';
    html += '<div class="formula-step__calc">' + sd.totalMonthlySavedHours.toFixed(1) + '時間 &times; ' + fmtYen(s.hourlyRate) + ' = ' + fmtYen(totalMonthlySaving) + '/月</div></div>';
    html += '</div>';
    $staffFormulaPanel.innerHTML = html;
  }

  /* renderTable は renderStaffView / renderExecView 内に統合済み */

  /* --- グラフ --- */
  function renderCharts(results, years) {
    var cd = buildCumulativeData(results, years);
    if (lineChart) lineChart.destroy();
    lineChart = new Chart(document.getElementById("lineChart"), {
      type: "line",
      data: { labels: cd.labels, datasets: [
        { label: "削減見込額（累積）", data: cd.savings, borderColor: "#10b981", backgroundColor: "rgba(16,185,129,.08)", fill: true, tension: .3, pointRadius: 0, pointHitRadius: 8, borderWidth: 2.5 },
        { label: "導入費用（累積）", data: cd.costs, borderColor: "#ef4444", backgroundColor: "rgba(239,68,68,.08)", fill: true, tension: .3, pointRadius: 0, pointHitRadius: 8, borderWidth: 2.5 },
      ]},
      options: { responsive: true, interaction: { mode: "index", intersect: false },
        plugins: { tooltip: { callbacks: { label: function (c) { return c.dataset.label + ": " + fmtYen(c.parsed.y); } } }, legend: { position: "bottom", labels: { usePointStyle: true, padding: 16 } } },
        scales: { x: { ticks: { callback: function (v, i) { var s = years <= 1 ? 1 : years <= 3 ? 3 : 6; return (i + 1) % s === 0 ? cd.labels[i] : ""; }, maxRotation: 0 }, grid: { display: false } }, y: { ticks: { callback: function (v) { return Math.abs(v) >= 1e4 ? Math.round(v / 1e4) + "万" : v.toLocaleString(); } }, grid: { color: "rgba(0,0,0,.04)" } } },
      },
    });
    if (barChart) barChart.destroy();
    barChart = new Chart(document.getElementById("barChart"), {
      type: "bar",
      data: { labels: results.map(function (r) { return r.name; }), datasets: [{ label: "導入費用", data: results.map(function (r) { return Math.round(r.totalCost); }), backgroundColor: "rgba(239,68,68,.7)", borderRadius: 6 }] },
      options: { responsive: true,
        plugins: { tooltip: { callbacks: { label: function (c) { return c.dataset.label + ": " + fmtYen(c.parsed.y); } } }, legend: { position: "bottom", labels: { usePointStyle: true, padding: 16 } } },
        scales: { x: { grid: { display: false } }, y: { ticks: { callback: function (v) { return Math.abs(v) >= 1e4 ? Math.round(v / 1e4) + "万" : v.toLocaleString(); } }, grid: { color: "rgba(0,0,0,.04)" } } },
      },
    });
  }

  /* ========================================
     9. 計算式可視化
     ======================================== */
  /* renderFormulas は renderStaffFormulas / buildExecFormulaHtml に統合済み */

  /* --- 明細ごとの内訳モーダル --- */
  function showItemDetail(idx) {
    if (!lastResults || !lastItemsRaw) return;
    var r = lastResults[idx];
    var raw = lastItemsRaw[idx];
    var s = getCommonSettings();
    var html = '<h3 id="modalTitle">' + esc(r.name) + ' の計算内訳</h3>';

    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">A</span>入力値</div>';
    if (raw.taskDesc) html += '<div class="formula-step__calc">業務内容: ' + esc(raw.taskDesc) + '</div>';
    html += '<div class="formula-step__calc">費用タイプ: ' + costTypeLabel(r.costType) + ' / 金額: ' + fmtYen(raw.cost) + ' / 初期費用: ' + fmtYen(raw.initialCost) + '</div>';
    html += '<div class="formula-step__calc">削減時間: ' + raw.savedMinutes + '分/回 / 発生頻度: ' + raw.timesPerDay + '回' + freqLabel(raw.freqType) + ' / 人数: ' + raw.people + '人</div></div>';

    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">B</span>月間の削減時間</div>';
    if (raw.freqType === "monthly") {
      html += '<div class="formula-step__desc">（削減分 &times; 回数/月 &times; 人数）&divide; 60</div>';
      html += '<div class="formula-step__calc">（' + raw.savedMinutes + ' &times; ' + raw.timesPerDay + ' &times; ' + raw.people + '）&divide; 60 = ' + r.monthlySavedHours.toFixed(1) + '時間/月</div></div>';
    } else if (raw.freqType === "yearly") {
      html += '<div class="formula-step__desc">（削減分 &times; 回数/年 &times; 人数）&divide; 60 &divide; 12</div>';
      html += '<div class="formula-step__calc">（' + raw.savedMinutes + ' &times; ' + raw.timesPerDay + ' &times; ' + raw.people + '）&divide; 60 &divide; 12 = ' + r.monthlySavedHours.toFixed(1) + '時間/月</div></div>';
    } else {
      html += '<div class="formula-step__desc">（削減分 &times; 回数/日 &times; 人数）&divide; 60 &times; 稼働日数</div>';
      html += '<div class="formula-step__calc">（' + raw.savedMinutes + ' &times; ' + raw.timesPerDay + ' &times; ' + raw.people + '）&divide; 60 &times; ' + s.workDays + ' = ' + r.monthlySavedHours.toFixed(1) + '時間/月</div></div>';
    }

    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">C</span>月間削減金額（人件費）</div>';
    html += '<div class="formula-step__calc">' + r.monthlySavedHours.toFixed(1) + '時間 &times; ' + fmtYen(s.hourlyRate) + ' = ' + fmtYen(r.monthlySaving) + '/月</div></div>';

    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">D</span>期間の費用内訳</div>';
    switch (r.costType) {
      case "onetime":
        html += '<div class="formula-step__calc">' + fmtYen(raw.cost) + '（買い切り）' + (raw.initialCost > 0 ? ' + ' + fmtYen(raw.initialCost) + '（初期費用）' : '') + ' = ' + fmtYen(r.totalCost) + '</div>';
        break;
      case "monthly":
        html += '<div class="formula-step__calc">' + fmtYen(raw.cost) + '/月 &times; 12 &times; ' + s.years + '年' + (raw.initialCost > 0 ? ' + ' + fmtYen(raw.initialCost) + '（初期費用）' : '') + ' = ' + fmtYen(r.totalCost) + '</div>';
        break;
      case "yearly":
        html += '<div class="formula-step__calc">' + fmtYen(raw.cost) + '/年 &times; ' + s.years + '年' + (raw.initialCost > 0 ? ' + ' + fmtYen(raw.initialCost) + '（初期費用）' : '') + ' = ' + fmtYen(r.totalCost) + '</div>';
        break;
    }
    html += '</div>';

    html += '<div class="formula-step"><div class="formula-step__title"><span class="formula-step__num">E</span>この項目の費用対効果(金額)</div>';
    html += '<div class="formula-step__calc">' + fmtYen(r.totalSaving) + '（削減金額）− ' + fmtYen(r.totalCost) + '（費用）= ' + fmtYen(r.profit) + '</div>';
    html += '<div class="formula-step__result">' + (r.profit >= 0 ? "+" : "") + fmtYenFriendly(r.profit) + '</div></div>';

    $modalBody.innerHTML = html;
    openModal($modal);
  }

  /* ========================================
     10. メイン計算実行
     ======================================== */
  function runCalc(silent) {
    var hourlyRate = clamp0($hourlyRate.value);
    var workDays = clamp0($workDays.value) || DEFAULT_WORK_DAYS;
    var years = parseInt($period.value);
    var cards = $itemList.querySelectorAll(".item-card");
    if (cards.length === 0) {
      if (!silent) {
        // ゼロステートにフォーカス
        if ($zeroState) $zeroState.scrollIntoView({ behavior: "smooth" });
      }
      return;
    }
    var itemsRaw = [], results = [];
    cards.forEach(function (card) { var d = getItemData(card); itemsRaw.push(d); results.push(calcItem(d, hourlyRate, workDays, years)); });
    lastResults = results; lastYears = years; lastItemsRaw = itemsRaw;
    // 初回計算時に入力モードからデフォルトビューを設定
    if (!autoCalcEnabled) {
      currentResultView = currentMode === "simple" ? "staff" : "exec";
    }
    renderAll(results, years);
    $resultArea.style.display = "block";
    if (!silent) $resultArea.scrollIntoView({ behavior: "smooth", block: "start" });
    autoCalcEnabled = true;
  }

  /* ========================================
     11. 自動更新（デバウンス）
     ======================================== */
  function scheduleAutoCalc() {
    if (!autoCalcEnabled) return;
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      if ($itemList.querySelectorAll(".item-card").length > 0) runCalc(true);
    }, 200);
  }

  /* ========================================
     12. ダウンロード共通
     ======================================== */
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a"); a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
  }
  function getCommonSettings() {
    var viewLabel = currentResultView === "staff" ? "現場向け" : "決裁者向け";
    return { hourlyRate: clamp0($hourlyRate.value), workDays: clamp0($workDays.value) || DEFAULT_WORK_DAYS, years: parseInt($period.value), modeName: viewLabel };
  }

  function buildFormulaText(prefix) {
    if (!lastResults || !lastSummary) return "";
    var s = getCommonSettings(), sd = lastSummary, lines = [];
    var p = prefix || "";
    lines.push(p + "月間削減時間 = 各項目の発生頻度（日/月/年）に応じて算出");
    lines.push(p + "  → 全項目合計: " + sd.totalMonthlySavedHours.toFixed(1) + "時間/月");
    lines.push(p + "月間削減見込額 = 月間削減時間 x 平均時給");
    lines.push(p + "  → " + sd.totalMonthlySavedHours.toFixed(1) + "時間 x " + fmtYen(s.hourlyRate) + " = " + fmtYen(sd.totalMonthlySaving) + "/月");
    lines.push(p + s.years + "年間の削減見込額 = " + fmtYen(sd.totalMonthlySaving) + " x 12 x " + s.years + " = " + fmtYen(sd.totalSaving));
    lines.push(p + "導入費用合計 = " + fmtYen(sd.totalCost) + "（各項目の費用タイプ別に算出し合算）");
    lines.push(p + "費用対効果(金額) = " + fmtYen(sd.totalSaving) + " - " + fmtYen(sd.totalCost) + " = " + fmtYen(sd.profit));
    lines.push(p + "もとが取れるまで = " + fmtBreakeven(sd.breakevenMonth));
    if (currentResultView === "exec" && sd.multiple > 0) {
      lines.push(p + "ROI（参考）= (" + fmtYen(sd.totalSaving) + " / " + fmtYen(sd.totalCost) + " - 1) x 100 = " + Math.round((sd.multiple - 1) * 100) + "%");
    }
    return lines.join("\n");
  }

  /* ========================================
     13. CSV出力
     ======================================== */
  function downloadCsv() {
    if (!lastResults || !lastSummary) return;
    var s = getCommonSettings(), sd = lastSummary, lines = [];
    lines.push("共通設定");
    lines.push("項目,値");
    lines.push("時給（円）," + s.hourlyRate);
    lines.push("営業日数（日/月）," + s.workDays);
    lines.push("比較期間（年）," + s.years);
    lines.push("ビュー," + s.modeName);
    lines.push("");
    lines.push("試算結果（合計）");
    lines.push("項目,値,算出元");
    lines.push(s.years + "年間の人件費削減見込額（＝創出可能価値）（円）," + Math.round(sd.totalSaving) + ",月間削減見込額x12x年数");
    lines.push("プラグイン費用合計（円）," + Math.round(sd.totalCost) + ",各明細の費用タイプ別合算");
    lines.push("費用対効果(金額)（円）," + Math.round(sd.profit) + ",人件費削減-プラグイン費用");
    lines.push("もとが取れるまで," + fmtBreakeven(sd.breakevenMonth) + ",累積の交差点月");
    if (currentResultView === "exec") lines.push("ROI（参考）," + (sd.multiple > 0 ? Math.round((sd.multiple - 1) * 100) + "%" : "—") + ",(削減見込額/費用-1)x100");
    lines.push("");
    lines.push("明細");
    lines.push("プラグイン名,業務内容,費用タイプ,金額（円）,初期費用（円）,削減時間（分/回）,発生頻度,対象人数,月間削減時間（時間）,月間削減見込額（円）,期間削減見込額（円）,導入費用（円）,費用対効果(金額)（円）");
    lastResults.forEach(function (r, i) {
      var raw = lastItemsRaw[i];
      lines.push(['"' + r.name.replace(/"/g, '""') + '"', '"' + (raw.taskDesc || "").replace(/"/g, '""') + '"', costTypeLabel(r.costType), raw.cost, raw.initialCost, raw.savedMinutes, raw.timesPerDay + freqLabel(raw.freqType), raw.people, r.monthlySavedHours.toFixed(1), Math.round(r.monthlySaving), Math.round(r.totalSaving), Math.round(r.totalCost), Math.round(r.profit)].join(","));
    });
    lines.push("");
    lines.push(CREDIT_TEXT);
    downloadBlob(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), "kintone-effect-data.csv");
  }

  /* ========================================
     14. TXT出力
     ======================================== */
  function downloadTxt() {
    if (!lastResults || !lastSummary) return;
    var s = getCommonSettings(), sd = lastSummary, L = [];
    L.push("kintone機能拡張 かんたんコスパ診断 ─ 上申用メモ");
    L.push("生成日時: " + nowStr());
    L.push("ビュー: " + s.modeName);
    L.push("");
    L.push("■ 背景");
    L.push("日常業務において手作業・転記・確認などの工数が発生しており、業務効率化の余地がある。");
    L.push("");
    L.push("■ 対策");
    L.push("kintoneプラグインの導入による業務改善を検討。");
    L.push("");
    L.push("■ 試算前提");
    L.push("  - 平均時給: " + fmtYen(s.hourlyRate));
    L.push("  - 稼働日数: " + s.workDays + "日/月");
    L.push("  - 比較期間: " + s.years + "年");
    L.push("  - 対象項目数: " + lastResults.length + "件");
    L.push("");
    L.push("■ 試算結果");
    L.push("  - " + s.years + "年間の人件費削減見込額（＝創出可能価値）: " + fmtYen(sd.totalSaving));
    L.push("  - プラグイン費用合計: " + fmtYen(sd.totalCost));
    L.push("  - 費用対効果(金額): " + fmtYen(sd.profit));
    L.push("  - もとが取れるまで: " + fmtBreakeven(sd.breakevenMonth));
    if (currentResultView === "exec") {
      L.push("  - ROI（参考）: " + (sd.multiple > 0 ? Math.round((sd.multiple - 1) * 100) + "%" : "—"));
    }
    if (currentResultView === "staff") {
      L.push("  - 人換算: " + fmtPersonDay(sd.totalMonthlySavedHours) + "人日/月（= " + fmtPersonMonth(sd.totalMonthlySavedHours) + "人月/月）");
    }
    var lossText = buildOpportunityLossText(sd, s.years, currentResultView === "staff");
    if (lossText) {
      L.push("");
      L.push("■ 導入しない場合のリスク");
      L.push("  " + lossText);
    }
    L.push("");
    L.push("■ 項目一覧");
    lastResults.forEach(function (r, i) {
      var raw = lastItemsRaw[i];
      var line = "  " + (i + 1) + ". " + r.name;
      if (raw.taskDesc) line += "【" + raw.taskDesc + "】";
      line += "（" + costTypeLabel(r.costType) + " " + fmtYen(r.totalCost) + "）";
      L.push(line);
    });
    L.push("");
    L.push("■ 計算の前提と式（要点）");
    L.push(buildFormulaText("  "));
    L.push("");
    L.push("■ 補足");
    L.push("本結果は入力値に基づく概算であり、導入効果を保証するものではありません。");
    L.push(""); L.push(CREDIT_TEXT);
    downloadBlob(new Blob([L.join("\r\n")], { type: "text/plain;charset=utf-8" }), "kintone-effect-memo.txt");
  }

  /* ========================================
     15. Markdown出力
     ======================================== */
  function downloadMd() {
    if (!lastResults || !lastSummary) return;
    var s = getCommonSettings(), sd = lastSummary, L = [];
    L.push("# kintone機能拡張 かんたんコスパ診断レポート");
    L.push(""); L.push("## ビュー・生成日時"); L.push("");
    L.push("- ビュー: **" + s.modeName + "**");
    L.push("- 生成日時: " + nowStr());
    L.push(""); L.push("## 前提（共通設定）"); L.push("");
    L.push("| 項目 | 値 |"); L.push("|---|---|");
    L.push("| 平均時給 | " + fmtYen(s.hourlyRate) + " |");
    L.push("| 稼働日数 | " + s.workDays + "日/月 |");
    L.push("| 比較期間 | " + s.years + "年 |");
    L.push(""); L.push("## 明細"); L.push("");
    L.push("| プラグイン名 | 業務内容 | 費用タイプ | 金額 | 初期費用 | 削減時間 | 発生回数 | 人数 |");
    L.push("|---|---|---|---|---|---|---|---|");
    lastResults.forEach(function (r, i) {
      var raw = lastItemsRaw[i];
      L.push("| " + r.name + " | " + (raw.taskDesc || "—") + " | " + costTypeLabel(r.costType) + " | " + fmtYen(raw.cost) + " | " + fmtYen(raw.initialCost) + " | " + raw.savedMinutes + "分 | " + raw.timesPerDay + "回" + freqLabel(raw.freqType) + " | " + raw.people + "人 |");
    });
    L.push(""); L.push("## 試算結果"); L.push("");
    L.push("- **" + s.years + "年間の人件費削減見込額（＝創出可能価値）**: " + fmtYen(sd.totalSaving));
    L.push("- **プラグイン費用合計**: " + fmtYen(sd.totalCost));
    L.push("- **費用対効果(金額)**: " + fmtYen(sd.profit));
    L.push("- **もとが取れるまで**: " + fmtBreakeven(sd.breakevenMonth));
    if (currentResultView === "exec") {
      L.push("- **ROI（参考）**: " + (sd.multiple > 0 ? Math.round((sd.multiple - 1) * 100) + "%" : "—"));
    }
    if (currentResultView === "staff") {
      L.push("- **人換算**: " + fmtPersonDay(sd.totalMonthlySavedHours) + "人日/月 (= " + fmtPersonMonth(sd.totalMonthlySavedHours) + "人月/月)");
    }
    var lossText = buildOpportunityLossText(sd, s.years, currentResultView === "staff");
    if (lossText) {
      L.push("");
      L.push("> " + lossText);
    }
    L.push(""); L.push("## 項目ごとの内訳"); L.push("");
    L.push("| プラグイン名 | 月間削減時間 | 月間削減金額(人件費) | 期間削減金額(人件費) | 導入費用 | 費用対効果(金額) |");
    L.push("|---|---|---|---|---|---|");
    lastResults.forEach(function (r) { L.push("| " + r.name + " | " + fmtTime(r.monthlySavedHours) + " | " + fmtYen(r.monthlySaving) + "/月 | " + fmtYen(r.totalSaving) + " | " + fmtYen(r.totalCost) + " | " + fmtYen(r.profit) + " |"); });

    L.push(""); L.push("## 計算式"); L.push("");
    L.push("```");
    L.push(buildFormulaText(""));
    L.push("```");

    L.push(""); L.push("## グラフ（数値サマリー）"); L.push("");
    var cd = buildCumulativeData(lastResults, s.years);
    var last = cd.labels.length;
    L.push("- 累積削減金額(人件費)（" + last + "ヶ月後）: " + fmtYen(cd.savings[last - 1]));
    L.push("- 累積の導入費用（" + last + "ヶ月後）: " + fmtYen(cd.costs[last - 1]));
    L.push(""); L.push("## 注意書き"); L.push(""); L.push("※ 本結果は入力値に基づく概算であり、導入効果を保証するものではありません。");
    L.push(""); L.push("---"); L.push(""); L.push(CREDIT_TEXT);
    downloadBlob(new Blob([L.join("\n")], { type: "text/markdown;charset=utf-8" }), "kintone-effect-report.md");
  }

  /* ========================================
     16. PDF出力
     ======================================== */
  function downloadPdf() {
    if (!lastResults || !lastSummary) return;
    var s = getCommonSettings(), sd = lastSummary;
    var isStaff = currentResultView === "staff";
    var overlay = document.createElement("div"); overlay.className = "pdf-overlay";
    overlay.innerHTML = '<div class="pdf-overlay__inner"><div class="pdf-overlay__spinner"></div><p>PDFを生成中...</p></div>';
    document.body.appendChild(overlay);

    var stage = document.createElement("div"); stage.className = "pdf-stage";
    var h = "";
    h += '<h1>kintone機能拡張 かんたんコスパ診断レポート</h1>';
    h += '<div class="pdf-meta">' + s.modeName + ' ／ 生成日時: ' + nowStr() + '</div>';

    h += '<h2>前提条件（共通設定）</h2>';
    h += '<table><tr><th>平均時給</th><th>稼働日数</th><th>比較期間</th><th>ビュー</th></tr>';
    h += '<tr><td>' + fmtYen(s.hourlyRate) + '</td><td>' + s.workDays + '日/月</td><td>' + s.years + '年</td><td>' + s.modeName + '</td></tr></table>';

    h += '<h2>入力明細</h2>';
    h += '<table><tr><th>プラグイン名</th><th>業務内容</th><th>費用タイプ</th><th>金額</th><th>初期費用</th><th>削減時間</th><th>発生頻度</th><th>人数</th></tr>';
    lastResults.forEach(function (r, i) {
      var raw = lastItemsRaw[i];
      h += '<tr><td>' + esc(r.name) + '</td><td>' + esc(raw.taskDesc || "—") + '</td><td>' + costTypeLabel(r.costType) + '</td><td>' + fmtYen(raw.cost) + '</td><td>' + fmtYen(raw.initialCost) + '</td><td>' + raw.savedMinutes + '分</td><td>' + raw.timesPerDay + '回' + freqLabel(raw.freqType) + '</td><td>' + raw.people + '</td></tr>';
    });
    h += '</table>';

    h += '<h2>診断結果</h2>';
    var monthlyNet = sd.monthlyNet;
    h += '<div class="kpi-grid">';
    if (isStaff) {
      h += '<div class="kpi-item"><div class="kpi-label">月に減る作業時間</div><div class="kpi-value">' + sd.totalMonthlySavedHours.toFixed(1) + '時間/月</div></div>';
      h += '<div class="kpi-item"><div class="kpi-label">人換算</div><div class="kpi-value">' + fmtPersonDay(sd.totalMonthlySavedHours) + '人日/月</div></div>';
      var dailyMin = getDailySavedMin(sd, s.workDays);
      h += '<div class="kpi-item"><div class="kpi-label">1日あたり</div><div class="kpi-value">' + dailyMin + '分/日</div></div>';
    } else {
      h += '<div class="kpi-item"><div class="kpi-label">月間の純効果（初期費用除く）</div><div class="kpi-value">' + (monthlyNet >= 0 ? '+' : '') + fmtYenFriendly(monthlyNet) + '/月</div></div>';
      h += '<div class="kpi-item"><div class="kpi-label">投資回収期間</div><div class="kpi-value">' + fmtBreakeven(sd.breakevenMonth) + '</div></div>';
      h += '<div class="kpi-item"><div class="kpi-label">' + s.years + '年間の費用対効果</div><div class="kpi-value">' + (sd.profit >= 0 ? '+' : '') + fmtYenFriendly(sd.profit) + '</div></div>';
    }
    h += '</div>';
    var lossMsg = buildOpportunityLossText(sd, s.years, isStaff);
    if (lossMsg) {
      h += '<div style="margin:12px 0 16px;padding:10px 14px;background:#fff7ed;border:1px solid #fed7aa;border-radius:6px;font-size:12px;font-weight:700;color:#c2410c;">' + lossMsg + '</div>';
    }

    h += '<h2>項目ごとの内訳</h2>';
    if (isStaff) {
      h += '<table><tr><th>プラグイン名</th><th>月に減る時間</th><th>何が楽になるか</th></tr>';
      lastResults.forEach(function (r, i) {
        var raw = lastItemsRaw[i];
        h += '<tr><td>' + esc(r.name) + '</td><td>' + fmtTime(r.monthlySavedHours) + '</td><td>' + esc(raw.taskDesc || "—") + '</td></tr>';
      });
    } else {
      h += '<table><tr><th>プラグイン名</th><th>月間削減時間</th><th>月間削減金額(人件費)</th><th>期間削減金額(人件費)</th><th>導入費用</th><th>費用対効果(金額)</th></tr>';
      lastResults.forEach(function (r) {
        h += '<tr><td>' + esc(r.name) + '</td><td>' + fmtTime(r.monthlySavedHours) + '</td><td>' + fmtYen(r.monthlySaving) + '/月</td><td>' + fmtYen(r.totalSaving) + '</td><td>' + fmtYen(r.totalCost) + '</td><td>' + fmtYen(r.profit) + '</td></tr>';
      });
    }
    h += '</table>';

    h += '<h2>グラフ</h2>';
    h += '<div class="pdf-charts"><canvas id="pdfLineChart" width="400" height="240"></canvas><canvas id="pdfBarChart" width="400" height="240"></canvas></div>';

    h += '<h2>計算のしくみ（要点）</h2>';
    h += '<div class="formula-section">';
    var fLines = buildFormulaText("").split("\n");
    fLines.forEach(function (line) {
      if (line.indexOf("=") === 0 || line.indexOf("→") !== -1) {
        h += '<p class="f-calc">' + esc(line) + '</p>';
      } else {
        h += '<p class="f-title">' + esc(line) + '</p>';
      }
    });
    h += '</div>';

    h += '<div class="pdf-disclaimer">※ 本結果は入力値に基づく概算であり、導入効果を保証するものではありません。</div>';
    h += '<div class="pdf-credit">' + CREDIT_TEXT + '</div>';
    stage.innerHTML = h;
    document.body.appendChild(stage);

    var cd = buildCumulativeData(lastResults, s.years);
    var pLC = new Chart(document.getElementById("pdfLineChart"), {
      type: "line", data: { labels: cd.labels, datasets: [
        { label: "削減見込額", data: cd.savings, borderColor: "#10b981", backgroundColor: "rgba(16,185,129,.08)", fill: true, tension: .3, pointRadius: 0, borderWidth: 2 },
        { label: "導入費用", data: cd.costs, borderColor: "#ef4444", backgroundColor: "rgba(239,68,68,.08)", fill: true, tension: .3, pointRadius: 0, borderWidth: 2 },
      ]}, options: { responsive: false, animation: false, plugins: { legend: { position: "bottom", labels: { font: { size: 10 } } } }, scales: { x: { ticks: { callback: function (v, i) { var st = s.years <= 1 ? 1 : s.years <= 3 ? 3 : 6; return (i + 1) % st === 0 ? cd.labels[i] : ""; }, maxRotation: 0, font: { size: 9 } }, grid: { display: false } }, y: { ticks: { callback: function (v) { return Math.abs(v) >= 1e4 ? Math.round(v / 1e4) + "万" : v.toLocaleString(); }, font: { size: 9 } }, grid: { color: "rgba(0,0,0,.04)" } } } },
    });
    var pBC = new Chart(document.getElementById("pdfBarChart"), {
      type: "bar", data: { labels: lastResults.map(function (r) { return r.name; }), datasets: [{ label: "導入費用", data: lastResults.map(function (r) { return Math.round(r.totalCost); }), backgroundColor: "rgba(239,68,68,.7)", borderRadius: 4 }] },
      options: { responsive: false, animation: false, plugins: { legend: { position: "bottom", labels: { font: { size: 10 } } } }, scales: { x: { grid: { display: false }, ticks: { font: { size: 9 } } }, y: { ticks: { callback: function (v) { return Math.abs(v) >= 1e4 ? Math.round(v / 1e4) + "万" : v.toLocaleString(); }, font: { size: 9 } }, grid: { color: "rgba(0,0,0,.04)" } } } },
    });

    setTimeout(function () {
      html2canvas(stage, { scale: 2, useCORS: true, backgroundColor: "#fff", logging: false }).then(function (canvas) {
        var pdf = new jspdf.jsPDF("p", "mm", "a4");
        var pW = pdf.internal.pageSize.getWidth(), pH = pdf.internal.pageSize.getHeight(), mg = 10;
        var cW = pW - mg * 2, iW = cW, iH = (canvas.height / canvas.width) * iW;
        if (iH <= pH - mg * 2) {
          pdf.addImage(canvas.toDataURL("image/png"), "PNG", mg, mg, iW, iH);
        } else {
          var sy = 0, rem = canvas.height;
          while (rem > 0) {
            var avail = pH - mg * 2, slH = Math.min((avail / iW) * canvas.width, rem);
            var sc = document.createElement("canvas"); sc.width = canvas.width; sc.height = slH;
            sc.getContext("2d").drawImage(canvas, 0, sy, canvas.width, slH, 0, 0, canvas.width, slH);
            pdf.addImage(sc.toDataURL("image/png"), "PNG", mg, mg, iW, (slH / canvas.width) * iW);
            sy += slH; rem -= slH;
            if (rem > 0) pdf.addPage();
          }
        }
        pdf.save("kintone-effect-report.pdf");
        pLC.destroy(); pBC.destroy(); stage.remove(); overlay.remove();
      }).catch(function (err) {
        console.error("PDF generation failed:", err);
        pLC.destroy(); pBC.destroy(); stage.remove(); overlay.remove();
      });
    }, 500);
  }

  /* ========================================
     17. AI用プロンプト生成 & コピー
     ======================================== */
  var $aiPromptBtn = $("aiPromptBtn");
  var $copyToast = $("copyToast");

  function buildAiPrompt() {
    if (!lastResults || !lastSummary) return "";
    var s = getCommonSettings(), sd = lastSummary, L = [];
    var isStaff = currentResultView === "staff";
    var viewLabel = isStaff ? "現場向け" : "決裁者向け";

    L.push("# kintone機能拡張 かんたんコスパ診断 ─ AI連携用データ");
    L.push("");
    L.push("## 1. 前提条件");
    L.push("");
    L.push("- 平均時給: " + fmtYen(s.hourlyRate));
    L.push("- 稼働日数: " + s.workDays + "日/月");
    L.push("- 比較期間: " + s.years + "年");
    L.push("- ビュー: " + viewLabel);
    L.push("");

    L.push("## 2. 明細（導入候補）");
    L.push("");
    lastResults.forEach(function (r, i) {
      var raw = lastItemsRaw[i];
      L.push("### " + (i + 1) + ". " + r.name);
      if (raw.taskDesc) L.push("- 業務内容: " + raw.taskDesc);
      L.push("- 費用タイプ: " + costTypeLabel(r.costType));
      L.push("- 金額: " + fmtYen(raw.cost) + "（初期費用: " + fmtYen(raw.initialCost) + "）");
      L.push("- 削減時間: " + raw.savedMinutes + "分/回 × " + raw.timesPerDay + "回" + freqLabel(raw.freqType) + " × " + raw.people + "人");
      L.push("- 月間削減時間: " + r.monthlySavedHours.toFixed(1) + "時間");
      if (isStaff) {
        L.push("- 人日換算: " + fmtPersonDay(r.monthlySavedHours) + "人日/月");
      } else {
        L.push("- 月間削減金額(人件費): " + fmtYen(r.monthlySaving));
        L.push("- " + s.years + "年間の費用: " + fmtYen(r.totalCost));
        L.push("- " + s.years + "年間削減金額(人件費): " + fmtYen(r.totalSaving));
        L.push("- 費用対効果(金額): " + fmtYen(r.profit));
      }
      L.push("");
    });

    L.push("## 3. 試算結果（合計）");
    L.push("");
    if (isStaff) {
      L.push("- 月に減る作業時間: " + sd.totalMonthlySavedHours.toFixed(1) + "時間/月");
      L.push("- 人換算: " + fmtPersonDay(sd.totalMonthlySavedHours) + "人日/月（= " + fmtPersonMonth(sd.totalMonthlySavedHours) + "人月/月）");
      L.push("- 1日あたり: " + getDailySavedMin(sd, s.workDays) + "分/日");
    } else {
      L.push("- 月間の純効果（初期費用除く）: " + fmtYen(sd.monthlyNet) + "（削減 " + fmtYen(sd.totalMonthlySaving) + " − 費用 " + fmtYen(sd.totalMonthlyCost) + "）");
      L.push("- 投資回収: " + fmtBreakeven(sd.breakevenMonth));
      L.push("- " + s.years + "年間の人件費削減見込額（＝創出可能価値）: " + fmtYen(sd.totalSaving));
      L.push("- 導入費用合計: " + fmtYen(sd.totalCost));
      L.push("- " + s.years + "年間の費用対効果: " + fmtYen(sd.profit));
      if (sd.multiple > 0) {
        L.push("- ROI（参考）: " + Math.round((sd.multiple - 1) * 100) + "%");
      }
    }
    var lossText = buildOpportunityLossText(sd, s.years, isStaff);
    if (lossText) {
      L.push("");
      L.push("> " + lossText);
    }
    L.push("");

    L.push("## 4. 計算式");
    L.push("");
    L.push("```");
    L.push(buildFormulaText(""));
    L.push("```");
    L.push("");

    L.push("## 5. AIへの依頼テンプレート");
    L.push("");
    L.push("上記の試算データをもとに、以下のいずれかを作成してください。");
    L.push("用途に合わせて1つ選んで指示してください。");
    L.push("");
    if (isStaff) {
      L.push("### A) 現場向け説明資料の作成");
      L.push("上記データをもとに、現場メンバー向けに「作業がどれだけラクになるか」を中心に説明する資料を作成してください。");
      L.push("");
      L.push("### B) 提案メールの作成");
      L.push("上記データをもとに、現場の作業削減効果を中心に説得するメールを作成してください。");
    } else {
      L.push("### A) 上申書の作成");
      L.push("上記データをもとに、社内承認用の上申書（A4で1〜2枚程度）を作成してください。");
      L.push("対象読者は決裁者（部長〜役員クラス）です。");
      L.push("構成例: 背景と課題 → 提案内容 → 期待効果（数値入り） → 費用 → 投資回収見込み → 結論");
      L.push("");
      L.push("### B) 提案メールの作成");
      L.push("上記データをもとに、kintoneプラグインの導入を社内関係者に提案するメール文面を作成してください。");
      L.push("簡潔かつ数値で説得力のある内容にしてください。");
      L.push("件名の候補も3つ提示してください。");
    }
    L.push("");
    L.push("### C) PowerPoint構成案の作成");
    L.push("上記データをもとに、社内プレゼン用のPowerPoint構成案（スライド構成とポイント）を作成してください。");
    L.push("10枚以内で、1スライドあたりの見出し・要点・想定ビジュアルを示してください。");
    L.push("");
    L.push("---");
    L.push("※ 本データは「kintone機能拡張 かんたんコスパ診断」ツールで生成した概算です。");
    L.push("");
    L.push(CREDIT_TEXT);

    return L.join("\n");
  }

  function copyAiPrompt() {
    if (!lastResults) return;
    var text = buildAiPrompt();
    navigator.clipboard.writeText(text).then(function () {
      showToast();
    }).catch(function () {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); showToast(); } catch (e) { /* noop */ }
      document.body.removeChild(ta);
    });
  }

  function showToast(msg) {
    if (msg) $copyToast.textContent = msg;
    $copyToast.classList.add("is-show");
    setTimeout(function () { $copyToast.classList.remove("is-show"); }, 2500);
  }

  /* ========================================
     18. モーダル管理（フォーカストラップ対応）
     ======================================== */
  var activeModal = null;

  function openModal(modalEl) {
    modalEl.classList.add("is-open");
    activeModal = modalEl;
    // フォーカスをモーダル内に移動
    var firstFocusable = modalEl.querySelector("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])");
    if (firstFocusable) firstFocusable.focus();
  }

  function closeModal(modalEl) {
    modalEl.classList.remove("is-open");
    activeModal = null;
  }

  // フォーカストラップ + Escape
  document.addEventListener("keydown", function (e) {
    if (!activeModal) return;
    if (e.key === "Escape") {
      closeModal(activeModal);
      return;
    }
    if (e.key === "Tab") {
      var focusables = activeModal.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])");
      if (focusables.length === 0) return;
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) { e.preventDefault(); last.focus(); }
      } else {
        if (document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    }
  });

  /* ========================================
     19. シェアボタン
     ======================================== */
  function initShareButtons() {
    var shareX = $("shareX");
    var shareFB = $("shareFB");
    var shareURL = $("shareURL");
    var pageUrl = window.location.href;
    var shareText = "kintoneプラグインの費用対効果を無料で診断できるツールです。";

    if (shareX) {
      shareX.addEventListener("click", function () {
        window.open("https://x.com/intent/tweet?text=" + encodeURIComponent(shareText) + "&url=" + encodeURIComponent(pageUrl), "_blank", "width=550,height=420");
      });
    }
    if (shareFB) {
      shareFB.addEventListener("click", function () {
        window.open("https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(pageUrl), "_blank", "width=550,height=420");
      });
    }
    if (shareURL) {
      shareURL.addEventListener("click", function () {
        navigator.clipboard.writeText(pageUrl).then(function () {
          showToast("URLをコピーしました");
        }).catch(function () {
          showToast("URLをコピーしました");
        });
      });
    }
  }

  /* ========================================
     20. イベントバインド
     ======================================== */
  $addItemBtn.addEventListener("click", function () { addItem(); updateStepper(2); });
  $calcBtn.addEventListener("click", function () { runCalc(false); });
  $pdfBtn.addEventListener("click", downloadPdf);
  $csvBtn.addEventListener("click", downloadCsv);
  $txtBtn.addEventListener("click", downloadTxt);
  $mdBtn.addEventListener("click", downloadMd);
  $aiPromptBtn.addEventListener("click", copyAiPrompt);

  // プリセットボタン
  document.querySelectorAll("[data-preset]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      loadPreset(btn.dataset.preset);
      updateStepper(2);
    });
  });

  // モードタブ
  $modeTabs.addEventListener("click", function (e) {
    var tab = e.target.closest(".mode-tab");
    if (tab && tab.dataset.mode) setMode(tab.dataset.mode);
  });

  // 結果タブ
  if ($resultTabs) {
    $resultTabs.addEventListener("click", function (e) {
      var tab = e.target.closest(".result-toggle__btn");
      if (tab && tab.dataset.view) switchResultView(tab.dataset.view);
    });
  }

  // 「決裁者向けの数字を見る」リンク
  document.addEventListener("click", function (e) {
    var switchBtn = e.target.closest("[data-switch-view]");
    if (switchBtn) {
      e.preventDefault();
      switchResultView(switchBtn.dataset.switchView);
      if ($resultArea) $resultArea.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  // アコーディオン（動的含む: 委任イベント）
  document.addEventListener("click", function (e) {
    var trigger = e.target.closest(".accordion__trigger");
    if (!trigger) return;
    // リンク型は除外（switchView用）
    if (trigger.dataset.switchView) return;
    var isOpen = trigger.classList.toggle("is-open");
    trigger.setAttribute("aria-expanded", isOpen ? "true" : "false");
    var panel = trigger.nextElementSibling;
    if (panel && panel.classList.contains("accordion__panel")) {
      panel.classList.toggle("is-open");
    }
  });

  // 内訳モーダル
  $modal.querySelector(".modal__backdrop").addEventListener("click", function () { closeModal($modal); });
  $modal.querySelector(".modal__close").addEventListener("click", function () { closeModal($modal); });
  document.addEventListener("click", function (e) {
    var btn = e.target.closest(".btn--detail");
    if (btn) showItemDetail(parseInt(btn.dataset.idx));
  });

  // 削減時間ガイドモーダル
  if ($guideModal) {
    $guideModal.querySelector(".modal__backdrop").addEventListener("click", function () { closeModal($guideModal); });
    $guideModal.querySelector(".modal__close").addEventListener("click", function () { closeModal($guideModal); });
  }

  // 自動更新（デバウンス） — .layout 内全体を対象
  var $layout = document.querySelector(".layout");
  if ($layout) {
    $layout.addEventListener("input", scheduleAutoCalc);
    $layout.addEventListener("change", scheduleAutoCalc);
  }

  // ステッパー: STEP1のフォーカス検出
  var step1Section = $("step1Section");
  if (step1Section) {
    step1Section.addEventListener("focusin", function () { updateStepper(1); });
  }
  var step2Section = $("step2Section");
  if (step2Section) {
    step2Section.addEventListener("focusin", function () { updateStepper(2); });
  }

  // ウインドウリサイズ時のスクロールヒント再チェック
  window.addEventListener("resize", checkScrollHint);

  // シェアボタン
  initShareButtons();

  // 初期化
  // URLクエリから初期ビューを取得
  var urlParams = new URLSearchParams(window.location.search);
  var initView = urlParams.get("view");
  if (initView === "exec") {
    setMode("detail");
    currentResultView = "exec";
  } else {
    setMode("simple");
    currentResultView = "staff";
  }
  updateStepper(1);
  updateZeroState();
})();
