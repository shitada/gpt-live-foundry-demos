(() => {
  const STEP_NAMES = {
    1: "Step 1: お車・ノンフリート等級・運転者の条件",
    2: "Step 2: 基本補償（対人・対物・人身傷害・搭乗者傷害）",
    3: "Step 3: 車両保険・免責金額・各種特約",
    4: "Step 4: お見積り確認・重要事項チェック",
  };

  const LABELS = {
    carModel: {
      prius: "トヨタ プリウス",
      nbox: "ホンダ N-BOX（軽）",
      harrier: "トヨタ ハリアー",
      freed: "ホンダ フリード",
    },
    ageCondition: {
      all: "全年齢補償",
      21: "21歳以上補償",
      26: "26歳以上補償",
      35: "35歳以上補償",
    },
    driverScope: {
      self: "本人限定",
      spouse: "本人・配偶者限定",
      family: "家族限定",
      unlimited: "限定なし",
    },
    licenseColor: {
      gold: "ゴールド免許",
      blue: "ブルー免許",
      green: "グリーン免許",
    },
    usagePurpose: {
      leisure_5000: "日常・レジャー（5,000km以下）",
      commute_10000: "通勤・通学（10,000km以下）",
      commute_15000: "通勤・通学（15,000km以下）",
      business: "業務使用",
    },
    personalInjuryScope: {
      in_car_only: "車内のみ補償特約あり",
      wide: "車内・車外ともに補償",
    },
    vehicleType: {
      general: "一般条件（フルカバー）",
      economy: "エコノミー（車対車＋限定A）",
      none: "車両保険なし",
    },
    deductible: {
      "0-0": "0-0万円",
      "0-10": "0-10万円（車対車免ゼロ）",
      "5-10": "5-10万円",
      "10-10": "10-10万円",
    },
    lawyerRider: {
      none: "なし",
      auto: "自動車事故のみ",
      auto_daily: "自動車＋日常生活",
    },
    familyBikeRider: {
      none: "なし",
      jison: "自損傷害型",
      jinshin: "人身傷害型",
    },
  };

  let currentStep = 1;

  function readState() {
    const val = (id) => document.getElementById(id)?.value;
    const chk = (id) => Boolean(document.getElementById(id)?.checked);
    const radio = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value;

    return {
      step: currentStep,
      carModel: val("carModel"),
      carYear: val("carYear"),
      aebDiscount: chk("aebDiscount"),
      grade: Number(val("grade")),
      accidentPeriod: Number(val("accidentPeriod")),
      ageCondition: val("ageCondition"),
      driverScope: val("driverScope"),
      licenseColor: val("licenseColor"),
      usagePurpose: val("usagePurpose"),
      bodilyInjury: val("bodilyInjury"),
      propertyDamage: val("propertyDamage"),
      propertyExcess: chk("propertyExcess"),
      personalInjuryAmount: val("personalInjuryAmount"),
      personalInjuryScope: val("personalInjuryScope"),
      passengerInjury: chk("passengerInjury"),
      vehicleType: radio("vehicleType") || "general",
      vehicleAmount: Number(val("vehicleAmount")),
      deductible: val("deductible"),
      newCarValueRider: chk("newCarValueRider"),
      rentalCarRider: chk("rentalCarRider"),
      lawyerRider: val("lawyerRider"),
      familyBikeRider: val("familyBikeRider"),
      personalLiabilityRider: chk("personalLiabilityRider"),
      otherCarRider: chk("otherCarRider"),
    };
  }

  function calculateQuote(s) {
    // Base liability & personal injury
    const carBase = { prius: 68000, nbox: 52000, harrier: 76000, freed: 64000 }[s.carModel] || 65000;
    const ageMult = { all: 1.65, "21": 1.25, "26": 1.0, "35": 0.92 }[s.ageCondition] || 1.0;
    const scopeMult = { self: 0.93, spouse: 0.97, family: 1.03, unlimited: 1.1 }[s.driverScope] || 1.0;
    const usageMult = {
      leisure_5000: 0.92,
      commute_10000: 1.0,
      commute_15000: 1.08,
      business: 1.18,
    }[s.usagePurpose] || 1.0;

    let basePremium = Math.round(carBase * ageMult * scopeMult * usageMult);

    // Personal injury & property excess
    const piMap = { "3000": 0, "5000": 2400, "10000": 4800, unlimited: 7800 };
    const piCost = (piMap[s.personalInjuryAmount] || 0) + (s.personalInjuryScope === "wide" ? 5600 : 0);
    const passengerCost = s.passengerInjury ? 4900 : 0;
    const propExcessCost = s.propertyExcess ? 1800 : 0;

    // Vehicle insurance
    let vehicleCost = 0;
    if (s.vehicleType !== "none") {
      const typeRate = s.vehicleType === "general" ? 1.0 : 0.62;
      const amtFactor = s.vehicleAmount / 200;
      const dedMult = { "0-0": 1.18, "0-10": 1.0, "5-10": 0.87, "10-10": 0.78 }[s.deductible] || 1.0;
      vehicleCost = Math.round(42000 * typeRate * amtFactor * dedMult);
      if (s.newCarValueRider) vehicleCost += 7200;
      if (s.rentalCarRider) vehicleCost += 4600;
    }

    // Optional riders
    const lawyerCost = { none: 0, auto: 2600, auto_daily: 4200 }[s.lawyerRider] || 0;
    const bikeCost = { none: 0, jison: 6800, jinshin: 13800 }[s.familyBikeRider] || 0;
    const liabilityCost = s.personalLiabilityRider ? 1900 : 0;
    const ridersTotal = piCost + passengerCost + propExcessCost + lawyerCost + bikeCost + liabilityCost;

    const subtotal = basePremium + vehicleCost + ridersTotal;

    // Grade & accident-period discount
    const noAccidentDiscountRate = Math.min(0.63, Math.max(0.19, (s.grade - 4) * 0.036));
    const accidentPenalty = s.accidentPeriod > 0 ? 0.16 : 0;
    const effectiveGradeRate = Math.max(0.05, noAccidentDiscountRate - accidentPenalty);
    const gradeDiscount = Math.round(subtotal * effectiveGradeRate);

    // Other discounts
    const goldDiscount = s.licenseColor === "gold" ? Math.round((subtotal - gradeDiscount) * 0.1) : 0;
    const aebDiscountAmt = s.aebDiscount ? Math.round((subtotal - gradeDiscount) * 0.09) : 0;
    const internetDiscount = 12000;

    const annual = Math.max(18500, Math.round((subtotal - gradeDiscount - goldDiscount - aebDiscountAmt - internetDiscount) / 100) * 100);
    const monthly = Math.round((annual * 1.05) / 12 / 10) * 10;

    return {
      basePremium,
      vehicleCost,
      ridersTotal,
      gradeDiscount,
      effectiveGradeRate,
      goldDiscount,
      aebDiscountAmt,
      internetDiscount,
      annual,
      monthly,
    };
  }

  function yen(n) {
    return "¥" + Number(n).toLocaleString("ja-JP");
  }

  function toggleVehicleRows(vehicleType) {
    const disabled = vehicleType === "none";
    const details = document.getElementById("vehicleDetailsRow");
    const riders = document.getElementById("vehicleRidersRow");
    if (details) details.style.opacity = disabled ? "0.45" : "1";
    if (riders) riders.style.opacity = disabled ? "0.45" : "1";
    ["vehicleAmount", "deductible", "newCarValueRider", "rentalCarRider"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.disabled = disabled;
    });
  }

  function renderUI() {
    const s = readState();
    toggleVehicleRows(s.vehicleType);
    const q = calculateQuote(s);

    document.getElementById("sidebarAnnual").innerHTML = `${yen(q.annual)}<span class="unit">/年</span>`;
    document.getElementById("sidebarMonthly").textContent = yen(q.monthly);

    const summaryRows = [
      ["現在のステップ", `Step ${s.step} / 4`],
      ["車種", LABELS.carModel[s.carModel]],
      ["等級・係数", `${s.grade}等級（${s.accidentPeriod === 0 ? "無事故" : `事故有 ${s.accidentPeriod}年`}）`],
      ["運転者条件", `${LABELS.ageCondition[s.ageCondition]} / ${LABELS.driverScope[s.driverScope]}`],
      ["人身傷害", `${s.personalInjuryAmount === "unlimited" ? "無制限" : s.personalInjuryAmount + "万円"}（${s.personalInjuryScope === "wide" ? "車内外" : "車内のみ"}）`],
      ["車両保険", LABELS.vehicleType[s.vehicleType]],
      ["免責金額", s.vehicleType === "none" ? "対象外" : LABELS.deductible[s.deductible]],
      ["弁護士特約", LABELS.lawyerRider[s.lawyerRider]],
    ];

    const listEl = document.getElementById("sidebarSummaryList");
    listEl.innerHTML = summaryRows
      .map(([k, v]) => `<div class="summary-list-row"><dt>${k}</dt><dd>${v}</dd></div>`)
      .join("");

    // Step 4 breakdown table
    const breakdownRows = [
      ["基本補償（対人・対物無制限）", `${LABELS.carModel[s.carModel]} / ${LABELS.ageCondition[s.ageCondition]} / ${LABELS.driverScope[s.driverScope]}`, yen(q.basePremium)],
      ["車両保険・関連特約", s.vehicleType === "none" ? "なし" : `${LABELS.vehicleType[s.vehicleType]}（${s.vehicleAmount}万円・免責${LABELS.deductible[s.deductible]}）`, yen(q.vehicleCost)],
      ["人身傷害・搭乗者・その他特約", `人身${s.personalInjuryAmount === "unlimited" ? "無制限" : s.personalInjuryAmount + "万"} / 弁護士:${LABELS.lawyerRider[s.lawyerRider]} / 個人賠償:${s.personalLiabilityRider ? "あり" : "なし"}`, yen(q.ridersTotal)],
      [`ノンフリート等級割引（${Math.round(q.effectiveGradeRate * 100)}%）`, `${s.grade}等級・事故有係数適用期間 ${s.accidentPeriod}年`, `<span class="discount-num">-${yen(q.gradeDiscount)}</span>`],
      ["ゴールド免許割引", LABELS.licenseColor[s.licenseColor], q.goldDiscount ? `<span class="discount-num">-${yen(q.goldDiscount)}</span>` : "¥0"],
      ["AEB（自動ブレーキ）割引", s.aebDiscount ? "適用あり" : "適用なし", q.aebDiscountAmt ? `<span class="discount-num">-${yen(q.aebDiscountAmt)}</span>` : "¥0"],
      ["インターネット割引", "新規・継続ネット申込", `<span class="discount-num">-${yen(q.internetDiscount)}</span>`],
    ];

    document.getElementById("breakdownBody").innerHTML = breakdownRows
      .map(([item, desc, amt]) => `<tr><td>${item}</td><td>${desc}</td><td class="num">${amt}</td></tr>`)
      .join("");

    document.getElementById("step4Annual").textContent = yen(q.annual);
    document.getElementById("step4Monthly").textContent = yen(q.monthly);

    window.dispatchEvent(new CustomEvent("insurance:state-changed", { detail: { state: s, quote: q } }));
  }

  function goToStep(stepNum) {
    currentStep = Number(stepNum);
    document.querySelectorAll(".step-panel").forEach((el) => {
      el.classList.toggle("active", Number(el.dataset.stepPanel) === currentStep);
    });
    document.querySelectorAll(".step-item").forEach((el) => {
      const n = Number(el.dataset.step);
      el.classList.toggle("active", n === currentStep);
      el.classList.toggle("done", n < currentStep);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
    renderUI();
  }

  // Expose helper for live-agent.js
  window.getInsuranceContextSummary = function () {
    const s = readState();
    const q = calculateQuote(s);
    return [
      `現在表示中: ${STEP_NAMES[s.step]}`,
      `車種: ${LABELS.carModel[s.carModel]} (${s.carYear}年式), AEB割引:${s.aebDiscount ? "ON" : "OFF"}`,
      `等級: ${s.grade}等級, 事故有係数適用期間: ${s.accidentPeriod}年, 免許: ${LABELS.licenseColor[s.licenseColor]}`,
      `運転者条件: ${LABELS.ageCondition[s.ageCondition]} / ${LABELS.driverScope[s.driverScope]} / ${LABELS.usagePurpose[s.usagePurpose]}`,
      `基本補償: 対人無制限, 対物:${s.propertyDamage === "unlimited" ? "無制限" : "2000万"}, 対物超過:${s.propertyExcess ? "ON" : "OFF"}, 人身傷害:${s.personalInjuryAmount}(${LABELS.personalInjuryScope[s.personalInjuryScope]}), 搭乗者傷害:${s.passengerInjury ? "ON" : "OFF"}`,
      `車両保険: ${LABELS.vehicleType[s.vehicleType]}, 金額:${s.vehicleAmount}万円, 免責:${LABELS.deductible[s.deductible]}, 新価特約:${s.newCarValueRider ? "ON" : "OFF"}, レンタカー特約:${s.rentalCarRider ? "ON" : "OFF"}`,
      `特約: 弁護士:${LABELS.lawyerRider[s.lawyerRider]}, ファミリーバイク:${LABELS.familyBikeRider[s.familyBikeRider]}, 個人賠償:${s.personalLiabilityRider ? "ON" : "OFF"}`,
      `現在の見積り: 年払 ${yen(q.annual)} / 月払目安 ${yen(q.monthly)}`,
    ].join("\n");
  };

  // Wire navigation & form changes
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-go-step]");
    if (btn) {
      goToStep(btn.dataset.goStep);
    }
  });

  document.querySelectorAll("[data-field]").forEach((el) => {
    el.addEventListener("change", renderUI);
  });

  // Demo completion modal
  const completeModal = document.getElementById("completeModal");
  document.getElementById("submitDemoBtn").addEventListener("click", () => {
    const s = readState();
    const q = calculateQuote(s);
    document.getElementById("modalSummary").innerHTML = `
      <div><strong>車種：</strong>${LABELS.carModel[s.carModel]}</div>
      <div><strong>等級：</strong>${s.grade}等級（事故有係数 ${s.accidentPeriod}年）</div>
      <div><strong>車両保険：</strong>${LABELS.vehicleType[s.vehicleType]}${s.vehicleType !== "none" ? `（免責 ${LABELS.deductible[s.deductible]}）` : ""}</div>
      <div><strong>年間保険料（デモ）：</strong>${yen(q.annual)}</div>
    `;
    completeModal.classList.remove("hidden");
  });

  document.getElementById("closeModalBtn").addEventListener("click", () => {
    completeModal.classList.add("hidden");
  });

  renderUI();
})();
