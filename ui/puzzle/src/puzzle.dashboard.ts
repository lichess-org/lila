import {
  Chart,
  LineElement,
  PointElement,
  RadarController,
  RadialLinearScale,
  Tooltip,
  Filler,
  type ChartData,
} from 'chart.js';

import { currentTheme } from 'lib/device';

Chart.register(RadarController, RadialLinearScale, PointElement, LineElement, Tooltip, Filler);
Chart.defaults.font.family = "'Noto Sans', sans-serif";

export function initModule(data: { radar: ChartData<'radar', number[], string> }) {
  const canvas = document.querySelector('.puzzle-dashboard__radar') as HTMLCanvasElement;
  const d = data.radar;

  if (!d?.datasets.length || !canvas) return;

  d.datasets[0] = {
    ...d.datasets[0],
    backgroundColor: 'rgb(189 130 35 / 0.2)',
    borderColor: 'rgb(189 130 35 / 1)',
    pointBackgroundColor: 'rgb(189 130 35 / 1)',
  };
  const fontColor = currentTheme() === 'dark' ? '#bababa' : '#4d4d4d';
  const lineColor = 'rgb(127 127 127 / 0.3)';

  const ratings = d.datasets[0].data;
  const isSmall = () => window.innerWidth < 500;
  const aspectRatio = () => (isSmall() ? 1 : 2);

  new Chart(canvas, {
    type: 'radar',
    data: d,
    options: {
      aspectRatio: aspectRatio(),
      onResize: chart => {
        if (chart.options.aspectRatio === aspectRatio()) return;
        chart.options.aspectRatio = aspectRatio();
        chart.resize();
      },
      scales: {
        r: {
          beginAtZero: false,
          suggestedMin: Math.min(...ratings) - 100,
          ticks: {
            display: false,
          },
          pointLabels: {
            color: fontColor,
            font: ({ chart }) => ({ size: chart.width < 800 ? 12 : 16 }),
            callback: (label, i) => {
              const lines = isSmall() ? label.split(' ') : [label];
              return [...lines, `${ratings[i]}`];
            },
          },
          grid: {
            color: lineColor,
          },
          angleLines: {
            color: lineColor,
          },
        },
      },
    },
  });
}
