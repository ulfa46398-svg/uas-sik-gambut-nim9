# Sistem Informasi Peringatan Dini Kebakaran Lahan Gambut (Sabangau)
**UAS Sistem Informasi Kehutanan** · Program Studi Teknologi Rekayasa Perangkat Lunak, Politeknik Pertanian Negeri Samarinda

## 1. Konsep Tampilan yang Dipilih
* **Digit Akhir NIM:** `9`
* **Konsep:** **Cerita Data (*Scrollytelling*)** — narasi bergulir dari periode relatif basah menuju kering ekstrem pada lahan gambut Sabangau, Kalimantan Tengah, dengan grafik interaktif yang berubah secara dinamis mengikuti posisi guliran pembaca.

## 2. Cara Menjalankan Secara Lokal
Aplikasi ini dibangun sebagai aplikasi web statis (HTML, CSS, JavaScript + Chart.js) tanpa *backend*.
1. Pastikan file `index.html`, `style.css`, `app.js`, dan `sabangau_sample.csv` berada dalam satu folder.
2. Jalankan menggunakan *local server* (karena browser memblokir `fetch()` CSV melalui protokol `file://`):
   * Menggunakan VS Code: klik kanan `index.html` $\rightarrow$ **Open with Live Server**.
   * Atau via terminal Python: `python -m http.server 8000`, lalu buka `http://localhost:8000`.

## 3. Tangkapan Layar Aplikas
![Tangkapan Layar 1](<Screenshot%202026-12-16%20175259.png>)
![Tangkapan Layar 2](<Screenshot%202026-12-16%20175408.png>)
![Tangkapan Layar 3](<Screenshot%202026-12-16%20175843.png>)
![Tangkapan Layar 4](<Screenshot%202026-12-16%20175608.png>)
![Tangkapan Layar 5](<Screenshot%202026-12-16%20175929.png>)

---

## 4. Ringkasan Satu Halaman (Evaluasi Model, Aturan Risiko & Keterbatasan)

### A. Perbandingan Metode Imputasi Data Hilang (W2 & W3)
Dataset `sabangau_sample.csv` terdiri dari 192 pengamatan harian dengan kekosongan data alami pada **Hari ke-114, 115, 116** (Muka Air Tanah, Kelembapan Tanah, Curah Hujan) dan **Hari ke-145** (Suhu Permukaan).
* **Metode yang Diimplementasikan:**
  1. **Interpolasi Linier** (menghubungkan titik valid sebelum dan sesudah celah secara proporsional).
  2. **Moving Average Jendela 5 Hari** (rata-rata nilai valid di sekitar titik kosong).
* **Metode Terbaik:** Berdasarkan pengujian *masking* acak 10% (19 titik data muka air tanah), **Interpolasi Linier** menghasilkan nilai **RMSE ($\approx 0,004 - 0,008\text{ m}$)** dan **MAPE ($< 1\%$)** yang secara konsisten lebih rendah dibandingkan *Moving Average*, karena perubahan muka air tanah harian bersifat kontinu mengikuti tren penurunan bertahap.

### B. Aturan Klasifikasi Risiko Kebakaran Gambut (W5)
Berbasis ambang regulasi muka air tanah kritis **$-0,40\text{ m}$** (PP No. 57 Tahun 2016):
1. **Rendah:** Muka air tanah $\ge -0,40\text{ m}$.
2. **Sedang:** $-0,70\text{ m} \le \text{Muka air tanah} < -0,40\text{ m}$.
3. **Tinggi:** $-1,00\text{ m} \le \text{Muka air tanah} < -0,70\text{ m}$ (atau kelembapan tanah $< 50\%$ tanpa hujan).
4. **Ekstrem:** Muka air tanah $< -1,00\text{ m}$ dan curah hujan $= 0\text{ m}$.

### C. Keterbatasan Aplikasi (W6)
* Proyeksi 4 hari ke depan ($h = 4$) menggunakan regresi linier 14 hari terakhir sehingga tidak memprediksi anomali hujan mendadak.
* Tidak mengimplementasikan model ARIMA/LSTM/GRU maupun skor PFVI skala 0–300 secara penuh.
* **Disclaimer:** Aplikasi ini adalah purwarupa akademik untuk keperluan UAS dan bukan alat peringatan dini kebakaran resmi.

## 5. Daftar Sumber dan Pustaka
* **Dataset:** `sabangau_sample.csv` (192 pengamatan harian lahan gambut Sabangau, Kalimantan Tengah).
* **Pustaka Grafik:** Chart.js (`https://cdn.jsdelivr.net/npm/chart.js`).
* **Rujukan Keilmuan:**
  * Mahdiyasa, A. W., et al. (2025). *Ecological Informatics*, doi:10.1016/j.ecoinf.2025.103532 & paket R `peatfr`.
  * Taufik, M., et al. (2022). *Agricultural and Forest Meteorology*.
  * Syam’ani (2025). *Pemrosesan Citra Penginderaan Jauh Berbasis Python dan Google Earth Engine, Vol. 1: Fundamentals*. ULM Press.
  * Peraturan Pemerintah (PP) Nomor 57 Tahun 2016 tentang Perlindungan dan Pengelolaan Ekosistem Gambut.
