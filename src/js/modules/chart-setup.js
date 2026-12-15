/**
 * Tree-shaken Modular Chart.js Setup
 * Hanya meregistrasikan Controller, Elements, Scales, dan Plugins yang digunakan aplikasi:
 * - LineController + LineElement + PointElement (Line chart tren 7 hari)
 * - DoughnutController + ArcElement (Pie/Doughnut status kehadiran)
 * - CategoryScale + LinearScale + Tooltip + Legend + Filler
 * Mengurangi ukuran bundle Chart.js dari ~210 KB (UMD) menjadi ±80-100 KB (ESM Tree-shaken).
 */

import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  BarController,
  BarElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler
} from 'chart.js';

Chart.register(
  LineController,
  LineElement,
  PointElement,
  BarController,
  BarElement,
  DoughnutController,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler
);

// Cap devicePixelRatio secara global untuk layar 4K/Retina
Chart.defaults.devicePixelRatio = Math.min(window.devicePixelRatio || 1, 2);
Chart.defaults.color = '#FFFFFF';
if (Chart.defaults.plugins?.legend?.labels) {
  Chart.defaults.plugins.legend.labels.color = '#FFFFFF';
}

// Pasang di window untuk kompatibilitas plugin/helper jika diperlukan
window.Chart = Chart;

export { Chart };
export default Chart;
