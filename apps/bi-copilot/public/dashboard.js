(() => {
  const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const REGIONS = ["関東", "関西", "中部", "九州"];
  const CHANNELS = ["オンライン", "直営店舗", "アプリ"];
  const CATEGORIES = ["家電・ガジェット", "アパレル", "日用品", "食品・飲料"];

  const METRIC_LABELS = {
    sales: "売上高（万円）",
    profit: "粗利額（万円）",
    marginRate: "粗利率（%）",
    orders: "注文数（件）",
  };

  const PALETTE = ["#118dff", "#e66c37", "#00a599", "#6b007b", "#f2c811"];

  // Planted business notes for root-cause discovery
  const BUSINESS_NOTES = [
    {
      id: "note-nov-stockout",
      month: 11,
      region: "関東",
      channel: "オンライン",
      category: "家電・ガジェット",
      alert: true,
      title: "【重要・11月急落要因】関東物流センターで主力スマート家電2機種が欠品",
      body: "11月4日〜24日にかけて関東倉庫で主力スマート家電の欠品が発生。これに伴いオンライン検索広告を一時停止したため、関東×オンライン×家電の売上が前月比約65%急落しました。12月1日に再入荷しV字回復しています。",
    },
    {
      id: "note-kansai-margin",
      month: 9,
      region: "関西",
      channel: "直営店舗",
      category: "アパレル",
      alert: true,
      title: "【粗利低下要因】関西エリアのアパレル夏物処分セール過多（8〜10月）",
      body: "関西の直営店舗・オンラインで夏物在庫の早期消化を目的に最大40%OFFセールを実施。売上高は伸びたものの、粗利率が通常の38%から24%前後まで低下しました。",
    },
    {
      id: "note-app-growth",
      month: 10,
      region: "九州",
      channel: "アプリ",
      category: "食品・飲料",
      alert: false,
      title: "【好調トピック】九州・中部でアプリ定期便（食品・飲料）が急成長",
      body: "下半期から開始したアプリ限定のポイント2倍定期便キャンペーンが奏功。九州・中部を中心にリピート注文数が前年比+35%、粗利率も安定して推移しています。",
    },
  ];

  // Deterministic realistic dataset generator (576 rows)
  function buildDataset() {
    const rows = [];
    const regionWeight = { 関東: 1.55, 関西: 1.15, 中部: 0.85, 九州: 0.75 };
    const channelWeight = { オンライン: 1.35, 直営店舗: 1.0, アプリ: 0.8 };
    const catBase = {
      "家電・ガジェット": { sales: 320, margin: 0.28, aov: 2.8 },
      アパレル: { sales: 210, margin: 0.39, aov: 1.1 },
      日用品: { sales: 165, margin: 0.32, aov: 0.55 },
      "食品・飲料": { sales: 185, margin: 0.34, aov: 0.65 },
    };
    const seasonal = [0.92, 0.88, 1.04, 0.98, 1.02, 1.06, 1.12, 1.08, 1.01, 1.05, 1.07, 1.28];

    for (const month of MONTHS) {
      for (const region of REGIONS) {
        for (const channel of CHANNELS) {
          for (const category of CATEGORIES) {
            const base = catBase[category];
            const jitter = 0.96 + (((month * 13 + region.length * 7 + channel.length * 5 + category.length * 3) % 9) * 0.01);
            let sales = base.sales * regionWeight[region] * channelWeight[channel] * seasonal[month - 1] * jitter;
            let margin = base.margin;

            // Story 1: November steep drop in 関東 x オンライン x 家電・ガジェット (+ spillover in オンライン)
            if (month === 11 && channel === "オンライン") {
              if (region === "関東" && category === "家電・ガジェット") {
                sales *= 0.28;
                margin = 0.23;
              } else if (region === "関東") {
                sales *= 0.62;
              } else if (category === "家電・ガジェット") {
                sales *= 0.58;
              }
            }

            // Story 2: Kansai Apparel margin drop in Aug-Oct
            if (region === "関西" && category === "アパレル" && month >= 8 && month <= 10) {
              sales *= 1.18;
              margin = 0.24;
            }

            // Story 3: App channel strong H2 growth in Kyushu & Chubu
            if (channel === "アプリ" && month >= 7) {
              const growth = 1 + (month - 6) * 0.06;
              sales *= region === "九州" || region === "中部" ? growth * 1.18 : growth;
              if (category === "食品・飲料") margin += 0.03;
            }

            const salesRounded = Math.round(sales);
            const profitRounded = Math.round(salesRounded * margin);
            const orders = Math.max(10, Math.round(salesRounded / base.aov));
            rows.push({
              month,
              region,
              channel,
              category,
              sales: salesRounded, // 万円
              profit: profitRounded, // 万円
              orders,
            });
          }
        }
      }
    }
    return rows;
  }

  const DATASET = buildDataset();

  const state = {
    metric: "sales",
    period: "all",
    region: "all",
    channel: "all",
    category: "all",
    chartType: "line",
    groupBy: "none",
    highlightMonth: 11,
    rankingDimension: "category",
    rankingMetric: "sales",
    shareDimension: "channel",
    shareMetric: "sales",
  };

  let mainChart = null;
  let rankingChart = null;
  let shareChart = null;
  let toastTimer = null;

  function periodMonths(period) {
    if (period === "h1") return [1, 2, 3, 4, 5, 6];
    if (period === "h2") return [7, 8, 9, 10, 11, 12];
    if (period === "q4") return [10, 11, 12];
    if (period === "m11") return [11];
    return MONTHS;
  }

  function filterRows() {
    const months = new Set(periodMonths(state.period));
    return DATASET.filter(
      (r) =>
        months.has(r.month) &&
        (state.region === "all" || r.region === state.region) &&
        (state.channel === "all" || r.channel === state.channel) &&
        (state.category === "all" || r.category === state.category)
    );
  }

  function aggregateMetric(rows, metric) {
    const sales = rows.reduce((a, b) => a + b.sales, 0);
    const profit = rows.reduce((a, b) => a + b.profit, 0);
    const orders = rows.reduce((a, b) => a + b.orders, 0);
    if (metric === "sales") return sales;
    if (metric === "profit") return profit;
    if (metric === "orders") return orders;
    if (metric === "marginRate") return sales > 0 ? Number(((profit / sales) * 100).toFixed(1)) : 0;
    return sales;
  }

  function fmtYenMan(v) {
    if (v >= 10000) return `${(v / 10000).toFixed(2)}億円`;
    return `${v.toLocaleString("ja-JP")}万円`;
  }

  function syncControlsFromState() {
    document.getElementById("metricSelect").value = state.metric;
    document.getElementById("periodSelect").value = state.period;
    document.getElementById("regionSelect").value = state.region;
    document.getElementById("channelSelect").value = state.channel;
    document.getElementById("categorySelect").value = state.category;
    document.getElementById("chartTypeSelect").value = state.chartType;
    document.getElementById("groupBySelect").value = state.groupBy;
  }

  function flashCard(cardId) {
    const el = document.getElementById(cardId);
    if (!el) return;
    el.classList.add("ai-highlight");
    setTimeout(() => el.classList.remove("ai-highlight"), 2200);
  }

  function showToast(text) {
    const toast = document.getElementById("aiActionToast");
    document.getElementById("aiActionToastText").textContent = text;
    toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add("hidden"), 5500);
  }

  function renderNotes(filteredNotes = null) {
    const list = filteredNotes || BUSINESS_NOTES;
    const container = document.getElementById("notesList");
    container.innerHTML = list
      .map(
        (n) => `
        <div class="note-item ${n.alert ? "alert" : ""}">
          <div class="note-meta">${n.month}月 / ${n.region} / ${n.channel} / ${n.category}</div>
          <strong>${n.title}</strong>
          <div>${n.body}</div>
        </div>`
      )
      .join("");
  }

  function renderDashboard() {
    syncControlsFromState();
    const rows = filterRows();
    const months = periodMonths(state.period);

    const totalSales = aggregateMetric(rows, "sales");
    const totalProfit = aggregateMetric(rows, "profit");
    const avgMargin = aggregateMetric(rows, "marginRate");
    const totalOrders = aggregateMetric(rows, "orders");

    document.getElementById("kpiSales").textContent = fmtYenMan(totalSales);
    document.getElementById("kpiSalesSub").textContent = `対象月数: ${months.length}ヶ月`;
    document.getElementById("kpiProfit").textContent = fmtYenMan(totalProfit);
    document.getElementById("kpiProfitSub").textContent = `1注文あたり粗利: 約${totalOrders ? Math.round((totalProfit * 10000) / totalOrders).toLocaleString("ja-JP") : 0}円`;
    document.getElementById("kpiMargin").textContent = `${avgMargin.toFixed(1)}%`;
    document.getElementById("kpiMarginSub").textContent = avgMargin < 30 ? "⚠️ 目標(32%)を下回っています" : "✅ 目標(32%)水準";
    document.getElementById("kpiOrders").textContent = `${totalOrders.toLocaleString("ja-JP")}件`;
    document.getElementById("kpiOrdersSub").textContent = `客単価目安: 約${totalOrders ? Math.round((totalSales * 10000) / totalOrders).toLocaleString("ja-JP") : 0}円`;

    const periodMap = { all: "通年(1-12月)", h1: "上半期", h2: "下半期", q4: "Q4(10-12月)", m11: "11月単月" };
    const groupMap = { none: "合計", channel: "チャネル別", region: "地域別", category: "カテゴリ別" };
    document.getElementById("activeFilterSummary").textContent =
      `フィルター：${periodMap[state.period]} / 地域:${state.region === "all" ? "すべて" : state.region} / チャネル:${state.channel === "all" ? "すべて" : state.channel} / カテゴリ:${state.category === "all" ? "すべて" : state.category}`;
    document.getElementById("mainChartTitle").textContent =
      `月次トレンド：${METRIC_LABELS[state.metric]}（${groupMap[state.groupBy]}）`;

    const anomalyPill = document.getElementById("anomalyPill");
    if (state.highlightMonth && months.includes(state.highlightMonth)) {
      anomalyPill.textContent = `🔍 ${state.highlightMonth}月を注目中`;
      anomalyPill.classList.remove("hidden");
    } else {
      anomalyPill.classList.add("hidden");
    }

    // 1. Main Chart
    const labels = months.map((m) => `${m}月`);
    const isStacked = state.chartType === "stacked_bar";
    const chartJsType = state.chartType === "line" ? "line" : "bar";
    let datasets = [];

    if (state.groupBy === "none") {
      const dataPoints = months.map((m) => aggregateMetric(rows.filter((r) => r.month === m), state.metric));
      datasets = [
        {
          label: METRIC_LABELS[state.metric],
          data: dataPoints,
          borderColor: "#118dff",
          backgroundColor: months.map((m) => (m === state.highlightMonth ? "#e66c37" : "rgba(17,141,255,0.75)")),
          pointBackgroundColor: months.map((m) => (m === state.highlightMonth ? "#e66c37" : "#118dff")),
          pointRadius: months.map((m) => (m === state.highlightMonth ? 7 : 4)),
          tension: 0.25,
          borderWidth: 3,
        },
      ];
    } else {
      const keys = state.groupBy === "channel" ? CHANNELS : state.groupBy === "region" ? REGIONS : CATEGORIES;
      datasets = keys.map((k, idx) => ({
        label: k,
        data: months.map((m) =>
          aggregateMetric(
            rows.filter((r) => r.month === m && r[state.groupBy] === k),
            state.metric
          )
        ),
        borderColor: PALETTE[idx % PALETTE.length],
        backgroundColor: PALETTE[idx % PALETTE.length] + "CC",
        tension: 0.25,
        borderWidth: 2.5,
      }));
    }

    if (mainChart) mainChart.destroy();
    mainChart = new Chart(document.getElementById("mainChart"), {
      type: chartJsType,
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: "top" } },
        scales: {
          x: { stacked: isStacked },
          y: { stacked: isStacked && state.metric !== "marginRate", beginAtZero: true },
        },
      },
    });

    // 2. Ranking Chart
    const rankDim = state.rankingDimension;
    const rankMetric = state.rankingMetric;
    const rankKeys = rankDim === "category" ? CATEGORIES : rankDim === "region" ? REGIONS : CHANNELS;
    const rankEntries = rankKeys
      .map((k) => ({ key: k, val: aggregateMetric(rows.filter((r) => r[rankDim] === k), rankMetric) }))
      .sort((a, b) => b.val - a.val);

    document.getElementById("rankingChartTitle").textContent =
      `${groupMap[rankDim]}ランキング（${METRIC_LABELS[rankMetric]}）`;

    if (rankingChart) rankingChart.destroy();
    rankingChart = new Chart(document.getElementById("rankingChart"), {
      type: "bar",
      data: {
        labels: rankEntries.map((e) => e.key),
        datasets: [
          {
            label: METRIC_LABELS[rankMetric],
            data: rankEntries.map((e) => e.val),
            backgroundColor: ["#118dff", "#00a599", "#f2c811", "#e66c37"],
            borderRadius: 6,
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
      },
    });

    // 3. Share Donut Chart
    const shareDim = state.shareDimension || (state.channel === "all" ? "channel" : "region");
    const shareKeys = shareDim === "channel" ? CHANNELS : shareDim === "region" ? REGIONS : CATEGORIES;
    const shareMetric = state.shareMetric || (state.metric === "marginRate" ? "sales" : state.metric);
    document.getElementById("shareChartTitle").textContent =
      `${groupMap[shareDim]} 構成比（${METRIC_LABELS[shareMetric]}）`;

    if (shareChart) shareChart.destroy();
    shareChart = new Chart(document.getElementById("shareChart"), {
      type: "doughnut",
      data: {
        labels: shareKeys,
        datasets: [
          {
            data: shareKeys.map((k) => aggregateMetric(rows.filter((r) => r[shareDim] === k), shareMetric)),
            backgroundColor: PALETTE,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: "right" } },
      },
    });

    window.dispatchEvent(new CustomEvent("bi:state-changed"));
  }

  function getSummaryForAI() {
    const rows = filterRows();
    const months = periodMonths(state.period);
    const totalSales = aggregateMetric(rows, "sales");
    const totalProfit = aggregateMetric(rows, "profit");
    const avgMargin = aggregateMetric(rows, "marginRate");
    const totalOrders = aggregateMetric(rows, "orders");
    const monthlySeries = months.map((m) => `${m}月:${aggregateMetric(rows.filter((r) => r.month === m), state.metric)}`).join(", ");

    return [
      `フィルター: 期間=${state.period}, 地域=${state.region}, チャネル=${state.channel}, カテゴリ=${state.category}`,
      `表示設定: 指標=${METRIC_LABELS[state.metric]}, グラフ=${state.chartType}, 分解軸=${state.groupBy}, ハイライト月=${state.highlightMonth || "なし"}`,
      `KPI合計: 総売上=${fmtYenMan(totalSales)}, 総粗利=${fmtYenMan(totalProfit)}, 平均粗利率=${avgMargin}%, 総注文数=${totalOrders}件`,
      `月次推移(${METRIC_LABELS[state.metric]}): ${monthlySeries}`,
    ].join("\n");
  }

  // Expose tool execution API for live-bi-agent.js
  window.biDashboard = {
    getSummary: getSummaryForAI,
    executeTool(name, args = {}) {
      if (name === "query_data_breakdown") {
        const groupBy = args.groupBy || "category";
        const metric = args.metric || state.metric || "sales";
        const region = args.region || state.region;
        const channel = args.channel || state.channel;
        const keys = groupBy === "category" ? CATEGORIES : groupBy === "region" ? REGIONS : CHANNELS;
        const baseRows = DATASET.filter(
          (r) =>
            (region === "all" || r.region === region) &&
            (channel === "all" || r.channel === channel)
        );

        // Automatically sync the visible dashboard charts to match what the AI is analyzing
        state.region = region;
        state.channel = channel;
        state.category = "all";
        state.metric = metric;
        state.groupBy = groupBy;
        state.rankingDimension = groupBy;
        state.rankingMetric = metric;
        state.shareDimension = groupBy;
        if (metric !== "marginRate") state.shareMetric = metric;

        if (args.monthA && args.monthB) {
          const mA = Number(args.monthA);
          const mB = Number(args.monthB);
          const minM = Math.min(mA, mB);
          const maxM = Math.max(mA, mB);
          if (maxM <= 6) state.period = "h1";
          else if (minM >= 10) state.period = "q4";
          else if (minM >= 7) state.period = "h2";
          else state.period = "all";
          state.chartType = "bar";
          state.highlightMonth = mB;

          const items = keys
            .map((k) => {
              const vA = aggregateMetric(baseRows.filter((r) => r.month === mA && r[groupBy] === k), metric);
              const vB = aggregateMetric(baseRows.filter((r) => r.month === mB && r[groupBy] === k), metric);
              const diff = Number((vB - vA).toFixed(1));
              const diffPct = vA > 0 ? Number((((vB - vA) / vA) * 100).toFixed(1)) : 0;
              return { name: k, [mA + "月"]: vA, [mB + "月"]: vB, diff, diffPct: `${diffPct >= 0 ? "+" : ""}${diffPct}%`, rawDiffPct: diffPct };
            })
            .sort((a, b) => b.rawDiffPct - a.rawDiffPct)
            .map(({ rawDiffPct, ...rest }) => rest);

          renderDashboard();
          flashCard("mainChartCard");
          flashCard("rankingChartCard");
          showToast(`AIが ${mA}月→${mB}月 の${groupBy}別比較を分析し、グラフを更新しました`);
          return { ok: true, groupBy, metric: METRIC_LABELS[metric], region, channel, monthA: mA, monthB: mB, rankingByGrowth: items };
        }

        const months = new Set(periodMonths(state.period));
        const periodRows = baseRows.filter((r) => months.has(r.month));
        const items = keys
          .map((k) => ({ name: k, value: aggregateMetric(periodRows.filter((r) => r[groupBy] === k), metric) }))
          .sort((a, b) => b.value - a.value);

        renderDashboard();
        flashCard("mainChartCard");
        flashCard("rankingChartCard");
        showToast(`AIが ${groupBy}別の内訳を分析し、グラフを更新しました`);
        return { ok: true, groupBy, metric: METRIC_LABELS[metric], region, channel, period: state.period, breakdown: items };
      }

      if (name === "set_dashboard_view") {
        if (args.region) state.region = args.region;
        if (args.channel) state.channel = args.channel;
        if (args.category) state.category = args.category;
        if (args.period) state.period = args.period;
        if (args.metric) {
          state.metric = args.metric;
          state.rankingMetric = args.metric;
          if (args.metric !== "marginRate") state.shareMetric = args.metric;
        }
        if (args.chartType) state.chartType = args.chartType;
        if (args.groupBy) state.groupBy = args.groupBy;
        if (typeof args.highlightMonth === "number") state.highlightMonth = args.highlightMonth;
        if (args.rankingDimension) state.rankingDimension = args.rankingDimension;
        if (args.shareDimension) state.shareDimension = args.shareDimension;
        renderDashboard();
        flashCard("mainChartCard");
        showToast(`AIがダッシュボードを更新しました（地域:${state.region} / チャネル:${state.channel} / カテゴリ:${state.category} / グラフ:${state.chartType}）`);
        return { ok: true, summary: getSummaryForAI() };
      }

      if (name === "update_dashboard_filters") {
        if (args.region) state.region = args.region;
        if (args.channel) state.channel = args.channel;
        if (args.category) state.category = args.category;
        if (args.period) state.period = args.period;
        if (args.metric) {
          state.metric = args.metric;
          state.rankingMetric = args.metric;
        }
        renderDashboard();
        flashCard("mainChartCard");
        showToast(`AIがフィルターを更新しました（地域:${state.region} / チャネル:${state.channel} / カテゴリ:${state.category} / 指標:${METRIC_LABELS[state.metric]}）`);
        return { ok: true, summary: getSummaryForAI() };
      }

      if (name === "change_main_chart") {
        if (args.chartType) state.chartType = args.chartType;
        if (args.groupBy) state.groupBy = args.groupBy;
        if (typeof args.highlightMonth === "number") state.highlightMonth = args.highlightMonth;
        renderDashboard();
        flashCard("mainChartCard");
        showToast(`AIがメイングラフを変更しました（${state.chartType} / 分解軸:${state.groupBy}）`);
        return { ok: true, summary: getSummaryForAI() };
      }

      if (name === "show_ranking_chart") {
        if (args.dimension) state.rankingDimension = args.dimension;
        if (args.metric) state.rankingMetric = args.metric;
        renderDashboard();
        flashCard("rankingChartCard");
        showToast(`AIがランキンググラフを更新しました（${state.rankingDimension}別 × ${METRIC_LABELS[state.rankingMetric]}）`);
        return { ok: true, summary: getSummaryForAI() };
      }

      if (name === "get_anomaly_notes") {
        const keywords = args.topic ? String(args.topic).split(/[\s,、]+/).filter(Boolean) : [];
        const matched = BUSINESS_NOTES.filter((n) => {
          if (args.month && n.month !== args.month) return false;
          if (args.region && args.region !== "all" && n.region !== args.region) return false;
          if (keywords.length > 0 && !keywords.some((kw) => `${n.title}${n.body}${n.category}${n.channel}`.includes(kw))) return false;
          return true;
        });
        const results = matched.length ? matched : BUSINESS_NOTES;
        renderNotes(results);
        showToast(`AIが関連する社内業務メモを ${results.length} 件照会しました`);
        return { ok: true, notes: results };
      }

      if (name === "set_share_chart") {
        if (args.dimension) state.shareDimension = args.dimension;
        if (args.metric) state.shareMetric = args.metric;
        renderDashboard();
        showToast(`AIが構成比グラフを更新しました（${state.shareDimension}別 × ${METRIC_LABELS[state.shareMetric]}）`);
        return { ok: true, summary: getSummaryForAI() };
      }

      if (name === "compare_months") {
        const mA = Number(args.monthA);
        const mB = Number(args.monthB);
        const baseRows = DATASET.filter(
          (r) =>
            (state.region === "all" || r.region === state.region) &&
            (state.channel === "all" || r.channel === state.channel) &&
            (state.category === "all" || r.category === state.category)
        );
        const rowsA = baseRows.filter((r) => r.month === mA);
        const rowsB = baseRows.filter((r) => r.month === mB);
        const sA = aggregateMetric(rowsA, "sales");
        const sB = aggregateMetric(rowsB, "sales");
        const pA = aggregateMetric(rowsA, "profit");
        const pB = aggregateMetric(rowsB, "profit");
        const mgA = aggregateMetric(rowsA, "marginRate");
        const mgB = aggregateMetric(rowsB, "marginRate");
        const salesDiffPct = sA > 0 ? Number((((sB - sA) / sA) * 100).toFixed(1)) : 0;
        state.highlightMonth = mB;
        renderDashboard();
        flashCard("mainChartCard");
        showToast(`AIが ${mA}月 と ${mB}月 を比較しました（売上 ${salesDiffPct >= 0 ? "+" : ""}${salesDiffPct}%）`);
        return {
          ok: true,
          comparison: {
            monthA: mA,
            monthB: mB,
            salesA: fmtYenMan(sA),
            salesB: fmtYenMan(sB),
            salesDiffPct: `${salesDiffPct}%`,
            profitA: fmtYenMan(pA),
            profitB: fmtYenMan(pB),
            marginRateA: `${mgA}%`,
            marginRateB: `${mgB}%`,
          },
        };
      }

      if (name === "reset_dashboard") {
        Object.assign(state, {
          metric: "sales",
          period: "all",
          region: "all",
          channel: "all",
          category: "all",
          chartType: "line",
          groupBy: "none",
          highlightMonth: 11,
          rankingDimension: "category",
          rankingMetric: "sales",
          shareDimension: "channel",
          shareMetric: "sales",
        });
        renderNotes(BUSINESS_NOTES);
        renderDashboard();
        showToast("AIがダッシュボードを初期状態にリセットしました");
        return { ok: true, summary: getSummaryForAI() };
      }

      return { ok: false, error: `Unknown tool: ${name}` };
    },
  };

  // Manual UI bindings
  const bindSelect = (id, key) => {
    document.getElementById(id).addEventListener("change", (e) => {
      state[key] = e.target.value;
      if (key === "metric") state.rankingMetric = e.target.value;
      renderDashboard();
    });
  };
  bindSelect("metricSelect", "metric");
  bindSelect("periodSelect", "period");
  bindSelect("regionSelect", "region");
  bindSelect("channelSelect", "channel");
  bindSelect("categorySelect", "category");
  bindSelect("chartTypeSelect", "chartType");
  bindSelect("groupBySelect", "groupBy");

  document.getElementById("resetFiltersBtn").addEventListener("click", () => {
    window.biDashboard.executeTool("reset_dashboard");
  });

  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = btn.dataset.preset;
      if (p === "overview") {
        window.biDashboard.executeTool("reset_dashboard");
      } else if (p === "nov_drop") {
        window.biDashboard.executeTool("update_dashboard_filters", { region: "関東", channel: "オンライン", category: "all", period: "h2", metric: "sales" });
        window.biDashboard.executeTool("change_main_chart", { chartType: "stacked_bar", groupBy: "category", highlightMonth: 11 });
      } else if (p === "kansai_margin") {
        window.biDashboard.executeTool("update_dashboard_filters", { region: "関西", channel: "all", category: "アパレル", period: "all", metric: "marginRate" });
        window.biDashboard.executeTool("change_main_chart", { chartType: "line", groupBy: "none", highlightMonth: 9 });
      } else if (p === "app_growth") {
        window.biDashboard.executeTool("update_dashboard_filters", { region: "all", channel: "アプリ", category: "all", period: "h2", metric: "sales" });
        window.biDashboard.executeTool("change_main_chart", { chartType: "stacked_bar", groupBy: "region", highlightMonth: 0 });
      }
    });
  });

  renderNotes(BUSINESS_NOTES);
  renderDashboard();
})();
