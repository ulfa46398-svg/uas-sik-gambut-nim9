let dataset = [];
let forecastData = [];
let mainChart = null;
let currentStep = 1;
let currentVar = "wt";

// 1. PARSER KHUSUS FORMAT CSV SABANGAU (menangani baris kosong & multi-koma ekspor Excel)
function parseSabangauNumber(raw, type) {
  if (!raw || raw.trim() === "") return null;
  const s = raw.trim();
  const commaCount = (s.match(/,/g) || []).length;

  if (commaCount <= 1) {
    let val = parseFloat(s.replace(",", "."));
    // Koreksi titik desimal bergeser pada beberapa baris WT ekstrem (-10,423 -> -1.0423; -104,265 -> -1.04265)
    if (type === "wt" && val < -2) {
      const sign = val < 0 ? -1 : 1;
      const digits = Math.abs(val).toString().replace(".", "");
      val = sign * parseFloat(digits[0] + "." + digits.slice(1));
    }
    return val;
  } else {
    // Format ribuan multi-koma (misal '-1,044,465,278' atau '6,174,685,315')
    const clean = s.replace(/,/g, "");
    if (type === "wt") {
      const sign = clean.startsWith("-") ? -1 : 1;
      const absDigits = clean.replace("-", "");
      return sign * parseFloat(absDigits[0] + "." + absDigits.slice(1));
    }
    if (type === "sm") {
      return parseFloat(clean.slice(0, 2) + "." + clean.slice(2));
    }
    return parseFloat(clean);
  }
}

async function loadCSV() {
  const response = await fetch("sabangau_sample.csv");
  const text = await response.text();
  const lines = text.split(/\r?\n/);

  const parsed = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // Split CSV dengan tetap menghormati tanda kutip "..."
    const cols = line.match(/(".*?"|[^",]+)(?=\s*,|\s*$)/g) || [];
    const cleanCols = line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/).map(c => c.replace(/^"|"$/g, "").trim());

    const dayVal = parseInt(cleanCols[0], 10);
    if (isNaN(dayVal)) continue;

    const temp = parseSabangauNumber(cleanCols[1], "temp");
    const wt = parseSabangauNumber(cleanCols[2], "wt");
    const sm = parseSabangauNumber(cleanCols[3], "sm");
    const rain = parseSabangauNumber(cleanCols[4], "rain");

    parsed.push({
      day: dayVal,
      tempRaw: temp,
      wtRaw: wt,
      smRaw: sm,
      rainRaw: rain,
      isMissing: temp === null || wt === null || sm === null || rain === null
    });
  }
  return parsed;
}

// 2. W2: METODE IMPUTASI (Interpolasi Linier & Moving Average)
function linearInterpolate(arr) {
  const res = [...arr];
  const n = res.length;
  for (let i = 0; i < n; i++) {
    if (res[i] === null) {
      let prevIdx = i - 1;
      while (prevIdx >= 0 && res[prevIdx] === null) prevIdx--;
      let nextIdx = i + 1;
      while (nextIdx < n && res[nextIdx] === null) nextIdx++;

      if (prevIdx >= 0 && nextIdx < n) {
        const slope = (res[nextIdx] - res[prevIdx]) / (nextIdx - prevIdx);
        res[i] = res[prevIdx] + slope * (i - prevIdx);
      } else if (prevIdx >= 0) {
        res[i] = res[prevIdx];
      } else if (nextIdx < n) {
        res[i] = res[nextIdx];
      }
    }
  }
  return res;
}

function movingAverageImpute(arr, windowSize = 5) {
  const res = [...arr];
  const n = res.length;
  const half = Math.floor(windowSize / 2);
  for (let i = 0; i < n; i++) {
    if (res[i] === null) {
      const neighbors = [];
      for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
        if (arr[j] !== null) neighbors.push(arr[j]);
      }
      if (neighbors.length > 0) {
        res[i] = neighbors.reduce((a, b) => a + b, 0) / neighbors.length;
      } else {
        // Fallback jika jendela terlalu sempit
        res[i] = linearInterpolate(arr)[i];
      }
    }
  }
  return res;
}

// 3. W3: EVALUASI IMPUTASI (Masking 10% acak -> RMSE & MAPE)
function evaluateImputation(series) {
  const validIndices = [];
  series.forEach((v, idx) => {
    if (v !== null && idx > 0 && idx < series.length - 1) validIndices.push(idx);
  });

  const sampleSize = Math.max(5, Math.round(validIndices.length * 0.1));
  const shuffled = [...validIndices].sort(() => Math.random() - 0.5);
  const maskedIndices = shuffled.slice(0, sampleSize);

  const maskedSeries = [...series];
  maskedIndices.forEach(idx => (maskedSeries[idx] = null));

  const linImp = linearInterpolate(maskedSeries);
  const maImp = movingAverageImpute(maskedSeries, 5);

  let linSqErr = 0, linPctErr = 0;
  let maSqErr = 0, maPctErr = 0;

  maskedIndices.forEach(idx => {
    const actual = series[idx];
    const eLin = Math.abs(actual - linImp[idx]);
    const eMa = Math.abs(actual - maImp[idx]);

    linSqErr += eLin * eLin;
    maSqErr += eMa * eMa;
    if (Math.abs(actual) > 1e-6) {
      linPctErr += (eLin / Math.abs(actual)) * 100;
      maPctErr += (eMa / Math.abs(actual)) * 100;
    }
  });

  return {
    sampleSize,
    linRMSE: Math.sqrt(linSqErr / sampleSize),
    linMAPE: linPctErr / sampleSize,
    maRMSE: Math.sqrt(maSqErr / sampleSize),
    maMAPE: maPctErr / sampleSize
  };
}

// 4. W4: PROYEKSI 4 LANGKAH KE DEPAN (Regresi Linier N=14 titik terakhir)
function forecastLinear(series, steps = 4, lookback = 14) {
  const n = series.length;
  const start = Math.max(0, n - lookback);
  const slice = series.slice(start);
  const m = slice.length;

  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (let i = 0; i < m; i++) {
    sumX += i;
    sumY += slice[i];
    sumXY += i * slice[i];
    sumXX += i * i;
  }
  const slope = (m * sumXY - sumX * sumY) / (m * sumXX - sumX * sumX);
  const intercept = (sumY - slope * sumX) / m;

  const forecasts = [];
  for (let h = 1; h <= steps; h++) {
    const xFuture = m - 1 + h;
    forecasts.push({
      day: n + h,
      wt: intercept + slope * xFuture
    });
  }
  return forecasts;
}

// 5. W5: KLASIFIKASI RISIKO
function classifyRisk(wt, sm, rain) {
  if (wt >= -0.4) {
    return { code: "low", label: "Rendah" };
  } else if (wt >= -0.7) {
    return { code: "mod", label: "Sedang" };
  } else if (wt >= -1.0 && !(wt < -1.0 && rain === 0)) {
    return { code: "high", label: "Tinggi" };
  } else {
    return { code: "ext", label: "Ekstrem" };
  }
}

// RENDER EVALUASI W3
function renderEvaluation() {
  const wtSeries = dataset.map(d => d.wtRaw);
  const stats = evaluateImputation(wtSeries);
  const better = stats.linRMSE <= stats.maRMSE ? "Interpolasi Linier" : "Moving Average (5 Hari)";

  document.getElementById("eval-results").innerHTML = `
    <div><strong>Sampel Uji Acak:</strong> ${stats.sampleSize} titik data Muka Air Tanah (10%)</div>
    <hr style="margin:6px 0; border:none; border-top:1px solid #cbd5e1;">
    <div>1. <strong>Interpolasi Linier:</strong> RMSE = <code>${stats.linRMSE.toFixed(4)} m</code> | MAPE = <code>${stats.linMAPE.toFixed(2)}%</code></div>
    <div>2. <strong>Moving Average (5-hari):</strong> RMSE = <code>${stats.maRMSE.toFixed(4)} m</code> | MAPE = <code>${stats.maMAPE.toFixed(2)}%</code></div>
    <div style="margin-top:6px; color:#0f766e;"><strong>Metode Terbaik:</strong> ${better} (galat lebih kecil pada deret waktu harian).</div>
  `;
}

// RENDER GRAFIK UTAMA (Berubah dinamis mengikuti babak Scrollytelling)
function updateChart() {
  const ctx = document.getElementById("mainChart").getContext("2d");
  if (mainChart) mainChart.destroy();

  const varMeta = {
    wt: { label: "Muka Air Tanah (m)", rawKey: "wtRaw", linKey: "wtLin", maKey: "wtMa", unit: "m" },
    sm: { label: "Kelembapan Tanah (%)", rawKey: "smRaw", linKey: "smLin", maKey: "smMa", unit: "%" },
    temp: { label: "Suhu Permukaan (°C)", rawKey: "tempRaw", linKey: "tempLin", maKey: "tempMa", unit: "°C" },
    rain: { label: "Curah Hujan (m/hari)", rawKey: "rainRaw", linKey: "rainLin", maKey: "rainMa", unit: "m" }
  }[currentVar];

  let subset = [...dataset];
  let showImputed = false;
  let showForecast = false;

  if (currentStep === 1) {
    subset = dataset.slice(0, 60);
    document.getElementById("chart-title").textContent = "Babak 1: Awal Pengamatan (Hari 1–60)";
    document.getElementById("chart-note").textContent = "Fase paling basah: muka air tanah turun bertahap dari −0,43 m menuju −0,78 m.";
  } else if (currentStep === 2 || currentStep === 3) {
    subset = dataset.slice(100, 155);
    showImputed = true;
    document.getElementById("chart-title").textContent = "Babak 2–3: Rekonstruksi Data Hilang (Hari 101–155)";
    document.getElementById("chart-note").textContent = "Perbandingan data sensor asli, hasil Interpolasi Linier, dan Moving Average pada celah hari ke-114–116 & 145.";
  } else if (currentStep === 4) {
    subset = dataset.slice(60, 192);
    showImputed = true;
    document.getElementById("chart-title").textContent = "Babak 4: Periode Kering Ekstrem (Hari 61–192)";
    document.getElementById("chart-note").textContent = "Muka air tanah menembus kedalaman −1,00 m (zona risiko Ekstrem).";
  } else if (currentStep === 5) {
    subset = dataset.slice(150, 192);
    showForecast = currentVar === "wt";
    document.getElementById("chart-title").textContent = "Babak 5: Proyeksi 4 Hari ke Depan (Hari 193–196)";
    document.getElementById("chart-note").textContent = "Garis putus-putus ungu menunjukkan proyeksi regresi linier 4 langkah ke depan.";
  }

  const labels = subset.map(d => `H-${d.day}`);
  const rawSeries = subset.map(d => d[varMeta.rawKey]);
  const linSeries = subset.map(d => d[varMeta.linKey]);
  const maSeries = subset.map(d => d[varMeta.maKey]);

  const datasets = [
    {
      label: `${varMeta.label} (Data Asli)`,
      data: rawSeries,
      borderColor: "#0f766e",
      backgroundColor: "rgba(15, 118, 110, 0.12)",
      borderWidth: 2,
      pointRadius: subset.map(d => (d.isMissing ? 0 : 2)),
      spanGaps: false,
      tension: 0.2
    }
  ];

  if (showImputed) {
    datasets.push({
      label: "Hasil Interpolasi Linier (W2)",
      data: linSeries,
      borderColor: "#f59e0b",
      borderDash: [5, 4],
      borderWidth: 2,
      pointRadius: subset.map(d => (d[varMeta.rawKey] === null ? 6 : 0)),
      pointStyle: "star",
      tension: 0.2
    });
    datasets.push({
      label: "Hasil Moving Average 5-Hari (W2)",
      data: maSeries,
      borderColor: "#3b82f6",
      borderDash: [2, 3],
      borderWidth: 1.8,
      pointRadius: 0,
      tension: 0.2
    });
  }

  // Garis ambang kritis -0.4 m khusus variabel Water Table
  if (currentVar === "wt") {
    const totalLen = showForecast ? labels.length + forecastData.length : labels.length;
    datasets.push({
      label: "Ambang Kritis Regulasi (−0,40 m)",
      data: Array(totalLen).fill(-0.4),
      borderColor: "#dc2626",
      borderDash: [6, 6],
      borderWidth: 1.5,
      pointRadius: 0
    });
  }

  if (showForecast) {
    forecastData.forEach(f => labels.push(`H-${f.day} (Proyeksi)`));
    const fcPlot = Array(subset.length - 1).fill(null);
    fcPlot.push(subset[subset.length - 1].wtLin);
    forecastData.forEach(f => fcPlot.push(f.wt));

    datasets.push({
      label: "Proyeksi 4 Hari (Regresi Linier)",
      data: fcPlot,
      borderColor: "#7c3aed",
      backgroundColor: "#7c3aed",
      borderDash: [4, 4],
      borderWidth: 2.5,
      pointRadius: 4
    });
  }

  mainChart = new Chart(ctx, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 14, font: { size: 11 } } }
      },
      scales: {
        y: {
          title: { display: true, text: varMeta.label }
        }
      }
    }
  });
}

// RENDER TABEL W1
function renderTable(filter = "all") {
  const tbody = document.getElementById("table-body");
  tbody.innerHTML = "";

  const filtered = dataset.filter(d => {
    if (filter === "missing") return d.isMissing;
    if (filter === "extreme") return d.risk.code === "ext";
    return true;
  });

  filtered.forEach(d => {
    const tr = document.createElement("tr");
    if (d.isMissing) tr.className = "missing-row";
    tr.innerHTML = `
      <td><strong>Hari ${d.day}</strong></td>
      <td>${d.tempLin.toFixed(1)} ${d.tempRaw === null ? "<em>(imp)</em>" : ""}</td>
      <td>${d.wtLin.toFixed(3)} ${d.wtRaw === null ? "<em>(imp)</em>" : ""}</td>
      <td>${d.smLin.toFixed(2)} ${d.smRaw === null ? "<em>(imp)</em>" : ""}</td>
      <td>${d.rainLin.toFixed(4)} ${d.rainRaw === null ? "<em>(imp)</em>" : ""}</td>
      <td>${d.isMissing ? "⚠️ Data Hilang (Ditambal)" : "✓ Lengkap"}</td>
      <td><span class="pill pill-${d.risk.code}">${d.risk.label}</span></td>
    `;
    tbody.appendChild(tr);
  });
}

// INISIALISASI APLIKASI
async function init() {
  const raw = await loadCSV();

  const tempLin = linearInterpolate(raw.map(d => d.tempRaw));
  const wtLin = linearInterpolate(raw.map(d => d.wtRaw));
  const smLin = linearInterpolate(raw.map(d => d.smRaw));
  const rainLin = linearInterpolate(raw.map(d => d.rainRaw));

  const tempMa = movingAverageImpute(raw.map(d => d.tempRaw));
  const wtMa = movingAverageImpute(raw.map(d => d.wtRaw));
  const smMa = movingAverageImpute(raw.map(d => d.smRaw));
  const rainMa = movingAverageImpute(raw.map(d => d.rainRaw));

  const counts = { low: 0, mod: 0, high: 0, ext: 0 };

  dataset = raw.map((d, idx) => {
    const risk = classifyRisk(wtLin[idx], smLin[idx], rainLin[idx]);
    counts[risk.code]++;
    return {
      ...d,
      tempLin: tempLin[idx],
      wtLin: wtLin[idx],
      smLin: smLin[idx],
      rainLin: rainLin[idx],
      tempMa: tempMa[idx],
      wtMa: wtMa[idx],
      smMa: smMa[idx],
      rainMa: rainMa[idx],
      risk
    };
  });

  // Update KPI & Ringkasan Risiko
  const breachDays = dataset.filter(d => d.wtLin < -0.4).length;
  document.getElementById("kpi-total").textContent = `${dataset.length} Hari`;
  document.getElementById("kpi-missing").textContent = `${dataset.filter(d => d.isMissing).length} Hari`;
  document.getElementById("kpi-breach").textContent = `${((breachDays / dataset.length) * 100).toFixed(0)}% (${breachDays} hr)`;

  document.getElementById("count-low").textContent = `${counts.low} Hari`;
  document.getElementById("count-mod").textContent = `${counts.mod} Hari`;
  document.getElementById("count-high").textContent = `${counts.high} Hari`;
  document.getElementById("count-ext").textContent = `${counts.ext} Hari`;

  // Proyeksi h=4
  forecastData = forecastLinear(wtLin, 4, 14);
  document.getElementById("kpi-forecast").textContent = `${forecastData[3].wt.toFixed(3)} m`;
  document.getElementById("forecast-list").innerHTML = forecastData
    .map(f => {
      const r = classifyRisk(f.wt, smLin[smLin.length - 1], 0);
      return `<div class="fc-item"><strong>Hari ke-${f.day}:</strong> ${f.wt.toFixed(3)} m<br>Status: <strong>${r.label}</strong></div>`;
    })
    .join("");

  renderEvaluation();
  renderTable("all");
  updateChart();

  // Event Listeners
  document.getElementById("var-select").addEventListener("change", e => {
    currentVar = e.target.value;
    updateChart();
  });

  document.getElementById("btn-retest").addEventListener("click", renderEvaluation);

  document.querySelectorAll(".filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      renderTable(btn.dataset.filter);
    });
  });

  // IntersectionObserver untuk Scrollytelling
  const steps = document.querySelectorAll(".step");
  const observer = new IntersectionObserver(
    entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          steps.forEach(s => s.classList.remove("active"));
          entry.target.classList.add("active");
          const newStep = parseInt(entry.target.dataset.step, 10);
          if (newStep !== currentStep) {
            currentStep = newStep;
            updateChart();
          }
        }
      });
    },
    { threshold: 0.55 }
  );

  steps.forEach(step => observer.observe(step));
}

init();