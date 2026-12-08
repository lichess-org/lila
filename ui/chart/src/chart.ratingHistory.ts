import 'chartjs-adapter-dayjs-4';
import {
  type ChartDataset,
  type Point,
  type ChartConfiguration,
  type PointStyle,
  type Plugin,
  Chart,
  PointElement,
  LinearScale,
  TimeScale,
  LineController,
  Tooltip,
  LineElement,
} from 'chart.js';
import zoomPlugin from 'chartjs-plugin-zoom';
import dayjs from 'dayjs';
import dayOfYear from 'dayjs/plugin/dayOfYear';
import duration from 'dayjs/plugin/duration';
import utc from 'dayjs/plugin/utc';

import { memoize } from 'lib';
import { perfName } from 'lib/game/perf';

import { fontColor, fontFamily, gridColor, hoverBorderColor, tooltipBgColor } from './index';
import type { PerfRatingHistory, PerfOrPuzzle } from './interface';

interface Opts {
  data: PerfRatingHistory[];
  singlePerfName?: PerfOrPuzzle;
}

type TsAndRating = { ts: number; rating: number };

type ChartPerf = {
  color: string;
  borderDash: number[];
  symbol: PointStyle;
};

type TimeButtonRanges = 'all' | '1y' | 'YTD' | '6m' | '3m' | '1m';
type TimeButton = { t: TimeButtonRanges; duration: duration.Duration };
type Drag = { kind: 'create' | 'move' | 'start' | 'end'; x: number; range: [number, number] };

Chart.register(PointElement, LinearScale, TimeScale, Tooltip, LineController, LineElement, zoomPlugin);
Chart.defaults.font = fontFamily();
dayjs.extend(duration);
dayjs.extend(dayOfYear);
dayjs.extend(utc);

const shortDash = [3];
const noDash: number[] = [];
const longDash = [10, 5];
// order from RatingChartApi
const styles: ChartPerf[] = [
  { color: '#009E73', borderDash: longDash, symbol: 'triangle' }, // UltraBullet
  { color: '#56B4E9', borderDash: noDash, symbol: 'circle' }, // Bullet
  { color: '#0072B2', borderDash: noDash, symbol: 'rectRot' }, // Blitz
  { color: '#009E73', borderDash: noDash, symbol: 'rect' }, // Rapid
  { color: '#459f3b', borderDash: noDash, symbol: 'triangle' }, // Classical
  { color: '#F0E442', borderDash: shortDash, symbol: 'triangle' }, // Correspondence
  { color: '#56B4E9', borderDash: longDash, symbol: 'rectRounded' }, // Crazyhouse
  { color: '#E69F00', borderDash: shortDash, symbol: 'circle' }, // Chess960
  { color: '#D55E00', borderDash: shortDash, symbol: 'rectRot' }, // KingOfTheHill
  { color: '#CC79A7', borderDash: shortDash, symbol: 'rect' }, // ThreeCheck
  { color: '#DF5353', borderDash: shortDash, symbol: 'triangle' }, // Antichess
  { color: '#66558C', borderDash: shortDash, symbol: 'triangle' }, // Atomic
  { color: '#99E699', borderDash: longDash, symbol: 'circle' }, // Horde
  { color: '#FFAEAA', borderDash: shortDash, symbol: 'rectRot' }, // RacingKings
  { color: '#0072B2', borderDash: longDash, symbol: 'triangle' }, //  Puzzle
];

const oneDay = 24 * 60 * 60 * 1000;

const dateFormat = memoize(() =>
  window.Intl && Intl.DateTimeFormat
    ? new Intl.DateTimeFormat(site.displayLocale, {
        month: 'short',
        day: '2-digit',
        year: 'numeric',
      }).format
    : (d: Date) => d.toLocaleDateString(),
);

export function initModule({ data, singlePerfName }: Opts): void {
  site.asset.loadI18n('variant').then(() => renderChart({ data, singlePerfName }));
}

function renderChart({ data, singlePerfName }: Opts) {
  $('.spinner').remove();

  const $el = $('canvas.rating-history');
  if (!$el.length) return;

  const singlePerfIndex = data.findIndex(x => x.name === singlePerfName);
  if (singlePerfName && !data[singlePerfIndex]?.points.length) {
    $el.hide();
    return;
  }

  const allData = makeDatasets(1, { data, singlePerfName }, singlePerfIndex);
  const startDate = allData.startDate;
  const endDate = allData.endDate;
  const weeklyData = makeDatasets(7, { data, singlePerfName }, singlePerfIndex);
  const biweeklyData = makeDatasets(14, { data, singlePerfName }, singlePerfIndex);
  const threeMonthsAgo = endDate.subtract(3, 'M');
  const initial = startDate < threeMonthsAgo ? threeMonthsAgo : startDate;
  let zoomedOut = initial.isSame(threeMonthsAgo);
  let brushRange: [number, number] = [initial.valueOf(), endDate.valueOf()];
  const brushCanvas = document.querySelector<HTMLCanvasElement>('canvas.rating-history-brush');
  if (!brushCanvas) return;

  const brushPlugin: Plugin<'line'> = {
    id: 'rating-history-brush',
    beforeDatasetsDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      const left = Math.max(chartArea.left, scales.x.getPixelForValue(brushRange[0]));
      const right = Math.min(chartArea.right, scales.x.getPixelForValue(brushRange[1]));
      ctx.save();
      ctx.beginPath();
      ctx.rect(chartArea.left, chartArea.top, chartArea.width, chartArea.height);
      ctx.clip();
      ctx.fillStyle = 'rgba(127, 127, 127, 0.24)';
      ctx.fillRect(chartArea.left, chartArea.top, Math.max(0, left - chartArea.left), chartArea.height);
      ctx.fillRect(right, chartArea.top, Math.max(0, chartArea.right - right), chartArea.height);
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(chartArea.left + 0.5, chartArea.top + 0.5, chartArea.width - 1, chartArea.height - 1);
      ctx.strokeStyle = 'rgba(127, 127, 127, 0.8)';
      ctx.beginPath();
      ctx.moveTo(left, chartArea.top);
      ctx.lineTo(left, chartArea.bottom);
      ctx.moveTo(right, chartArea.top);
      ctx.lineTo(right, chartArea.bottom);
      ctx.stroke();
      ctx.restore();
    },
  };

  const syncBrush = (min: number, max: number) => {
    brushRange = [min, max];
    Chart.getChart(brushCanvas)?.update('none');
  };

  const config: ChartConfiguration<'line'> = {
    type: 'line',
    data: {
      datasets: allData.ds,
    },
    options: {
      interaction: {
        mode: 'nearest',
        axis: 'x',
        intersect: false,
      },
      parsing: false,
      normalized: true,
      spanGaps: true,
      maintainAspectRatio: false,
      responsive: true,
      scales: {
        x: {
          min: initial.valueOf(),
          max: endDate.valueOf(),
          type: 'time',
          display: false,
          clip: false,
          ticks: {
            source: 'data',
            maxRotation: 0,
            minRotation: 0,
            sampleSize: 0,
            autoSkip: true,
          },
        },
        y: {
          type: 'linear',
          border: {
            display: false,
          },
          grid: {
            color: gridColor,
          },
          position: 'right',
          ticks: {
            align: 'end',
            mirror: true,
            maxTicksLimit: 7,
            format: {
              useGrouping: false,
              minimumFractionDigits: 0,
              maximumFractionDigits: 0,
            },
            minRotation: 0,
            maxRotation: 0,
            sampleSize: 0,
          },
        },
      },
      plugins: {
        zoom: {
          pan: {
            enabled: true,
            mode: 'x',
            onPanStart: ctx => {
              toggleEvents(ctx.chart as Chart<'line'>, true);
              $el.addClass('panning');
              return true; // why
            },
            onPan: ctx => syncBrush(ctx.chart.scales.x.min, ctx.chart.scales.x.max),
            onPanComplete: ctx => {
              toggleEvents(ctx.chart as Chart<'line'>, false);
              $el.removeClass('panning');
            },
          },
          zoom: {
            onZoom: ctx => syncBrush(ctx.chart.scales.x.min, ctx.chart.scales.x.max),
          },
          limits: {
            x: {
              min: startDate.valueOf(),
              max: endDate.valueOf(),
            },
          },
        },
        tooltip: {
          usePointStyle: true,
          boxPadding: 2,
          boxWidth: 8,
          boxHeight: 8,
          padding: 6,
          backgroundColor: tooltipBgColor,
          bodyColor: fontColor,
          titleColor: fontColor,
          borderColor: gridColor,
          borderWidth: 1,
          yAlign: 'center',
          caretPadding: 10,
          rtl: document.dir === 'rtl',
          callbacks: {
            title: items => dateFormat()(dayjs.utc(items[0].parsed.x).valueOf()),
            label(context) {
              return `${context.dataset.label}: ${context.formattedValue}`;
            },
          },
        },
      },
    },
  };

  const chart = new Chart($el[0] as HTMLCanvasElement, config);
  const brushChart = new Chart(brushCanvas, {
    type: 'line',
    data: {
      datasets: weeklyData.ds.map(ds => ({
        ...ds,
        pointRadius: 0,
        pointHoverRadius: 0,
        borderWidth: 0.6,
      })),
    },
    options: {
      animation: false,
      maintainAspectRatio: false,
      responsive: true,
      parsing: false,
      normalized: true,
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      scales: {
        x: {
          type: 'time',
          min: startDate.valueOf(),
          max: endDate.valueOf(),
          grid: { display: false },
          border: { display: false },
          ticks: { color: fontColor, maxTicksLimit: 6, maxRotation: 0, minRotation: 0 },
        },
        y: { display: false },
      },
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false },
      },
    },
    plugins: [brushPlugin],
  });

  const domainMin = startDate.valueOf();
  const domainMax = endDate.valueOf();
  const minRange = Math.min(oneDay * 7, domainMax - domainMin);
  const clampRange = (min: number, max: number): [number, number] => {
    min = Math.max(domainMin, Math.min(min, domainMax - minRange));
    max = Math.max(min + minRange, Math.min(max, domainMax));
    return [min, max];
  };

  const updateRange = (min: number, max: number) => {
    [min, max] = clampRange(min, max);
    $('.time-selector-buttons button').removeClass('active');
    const yearDiff = (later: number, earlier: number) => dayjs.utc(later).diff(earlier, 'year');
    const chartYear = yearDiff(chart.scales.x.max, chart.scales.x.min);
    const selectedYear = yearDiff(max, min);
    if (Math.abs(chartYear - selectedYear) >= 1) {
      zoomedOut = selectedYear >= 2;
      const newDs = zoomedOut ? (selectedYear >= 4 ? biweeklyData.ds : weeklyData.ds) : allData.ds;
      if (newDs !== chart.data.datasets) chart.data.datasets = newDs;
      chart.update('none');
    }
    syncBrush(min, max);
    if (chart.scales.x.min !== min || chart.scales.x.max !== max) chart.zoomScale('x', { min, max });
  };

  let drag: Drag | undefined;

  const pixelX = (event: PointerEvent) => {
    const rect = brushCanvas.getBoundingClientRect();
    return ((event.clientX - rect.left) / rect.width) * brushChart.width;
  };
  const brushValue = (event: PointerEvent) => brushChart.scales.x.getValueForPixel(pixelX(event));
  const onPointerDown = (event: PointerEvent) => {
    const x = pixelX(event);
    const area = brushChart.chartArea;
    if (x < area.left || x > area.right) return;
    const value = brushValue(event);
    if (value === undefined) return;
    const left = brushChart.scales.x.getPixelForValue(brushRange[0]);
    const right = brushChart.scales.x.getPixelForValue(brushRange[1]);
    const kind =
      Math.abs(x - left) <= 8
        ? 'start'
        : Math.abs(x - right) <= 8
          ? 'end'
          : x > left && x < right
            ? 'move'
            : 'create';
    drag = { kind, x: value, range: [...brushRange] };
    brushCanvas.setPointerCapture(event.pointerId);
    brushCanvas.classList.add('dragging');
    toggleEvents(chart, true);
    event.preventDefault();
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag) {
      const x = pixelX(event);
      const left = brushChart.scales.x.getPixelForValue(brushRange[0]);
      const right = brushChart.scales.x.getPixelForValue(brushRange[1]);
      brushCanvas.style.cursor =
        Math.abs(x - left) <= 8 || Math.abs(x - right) <= 8
          ? 'ew-resize'
          : x > left && x < right
            ? 'grab'
            : 'crosshair';
      return;
    }

    const value = brushValue(event);
    if (value === undefined) return;

    const delta = value - drag.x;
    const [start, end] = drag.range;

    if (drag.kind === 'move') updateRange(start + delta, end + delta);
    else if (drag.kind === 'start') updateRange(value, end);
    else if (drag.kind === 'end') updateRange(start, value);
    else if (value >= drag.x) updateRange(drag.x, Math.max(value, drag.x + minRange));
    else updateRange(Math.min(value, drag.x - minRange), drag.x);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!drag) return;
    drag = undefined;
    brushCanvas.classList.remove('dragging');
    toggleEvents(chart, false);
    if (brushCanvas.hasPointerCapture(event.pointerId)) brushCanvas.releasePointerCapture(event.pointerId);
  };

  brushCanvas.addEventListener('pointerdown', onPointerDown);
  brushCanvas.addEventListener('pointermove', onPointerMove);
  brushCanvas.addEventListener('pointerup', onPointerUp);
  brushCanvas.addEventListener('pointercancel', onPointerUp);
  brushCanvas.style.touchAction = 'none';
  $el[0]!.style.touchAction = 'pan-y';

  const activeIfDuration = (d: duration.Duration) => (initial.isSame(endDate.subtract(d)) ? 'active' : '');
  const timeBtn = (b: TimeButton) =>
    `<button class = "btn-rack__btn ${activeIfDuration(b.duration)}">${b.t}</button>`;
  const buttons: TimeButton[] = [
    { t: '1m', duration: dayjs.duration(1, 'months') },
    { t: '3m', duration: dayjs.duration(3, 'months') },
    { t: '6m', duration: dayjs.duration(6, 'months') },
    { t: 'YTD', duration: dayjs.duration(endDate.dayOfYear(), 'd') },
    { t: '1y', duration: dayjs.duration(1, 'y') },
    { t: 'all', duration: dayjs.duration(endDate.diff(startDate, 'd'), 'd') },
  ];

  $('.time-selector-buttons')
    .html(
      buttons
        .filter(b => startDate.isBefore(endDate.subtract(b.duration)) || b.t === 'all')
        .map(b => timeBtn(b))
        .join(''),
    )
    .on('mousedown', 'button', function (this: HTMLButtonElement) {
      const selected = buttons.find(b => b.t === this.textContent);
      if (selected) {
        const min = Math.max(startDate.valueOf(), endDate.subtract(selected.duration).valueOf());
        updateRange(min, endDate.valueOf());
        this.classList.add('active');
      }
    });
  chart.zoomScale('x', { min: initial.valueOf(), max: endDate.valueOf() });
}

function makeDatasets(step: number, { data, singlePerfName }: Opts, singlePerfIndex: number) {
  const indexFilter = (_p: ChartPerf | PerfRatingHistory, i: number) =>
    !singlePerfName || i === singlePerfIndex;
  const minMax = (d: PerfRatingHistory) => [getDate(d.points[0]), getDate(d.points[d.points.length - 1])];
  const filteredData = data.filter(indexFilter);
  const dates = filteredData.filter(p => p.points.length).flatMap(minMax);
  let startDate = dayjs.utc(Math.min(...dates));
  let endDate = dayjs.utc(Math.max(...dates));
  const ds: ChartDataset<'line'>[] = filteredData.map((serie, i) => {
    const originalDatesAndRatings = serie.points.map(r => ({
      ts: getDate(r),
      rating: r[3],
    }));
    const perfStyle = styles.filter(indexFilter)[i];
    const data = smoothDates(originalDatesAndRatings, step, startDate.valueOf());
    return {
      indexAxis: 'x',
      type: 'line',
      label: serie.name === 'puzzle' ? i18n.site.puzzles : perfName(serie.name),
      borderColor: perfStyle.color,
      hoverBorderColor,
      backgroundColor: perfStyle.color,
      pointRadius: data.length === 1 ? 3 : 0,
      pointHoverRadius: 5,
      pointHoverBorderWidth: 0.5,
      pointHoverBorderColor: '#fff9',
      data,
      pointStyle: perfStyle.symbol,
      borderWidth: 1.5,
      tension: 0,
      borderDash: perfStyle.borderDash,
      stepped: false,
      animation: false,
    };
  });
  if (endDate.diff(startDate, 'day') < 1) {
    startDate = startDate.subtract(1, 'day');
    endDate = endDate.add(1, 'day');
  }
  return { ds: ds.filter(ds => ds.data.length), startDate, endDate };
}

function smoothDates(data: TsAndRating[], step: number, begin: number) {
  const oneStep = oneDay * step;
  if (!data.length) return [];

  const end = data[data.length - 1].ts;
  const reversed = data.slice().reverse();
  const allDates: number[] = [];
  for (let i = begin; i <= end; i += oneStep) allDates.push(i);
  // Ensure latest rating is always included (regardless of step or begin)
  if (allDates[allDates.length - 1] < end) {
    allDates.push(end);
  }
  const result: Point[] = [];
  for (let j = 0; j < allDates.length; j++) {
    const match = reversed.find(x => x.ts <= allDates[j]);
    if (match) result.push({ x: allDates[j], y: match.rating });
  }
  return result;
}

const toggleEvents = (chart: Chart<'line'>, stop: boolean) => {
  chart.options.events = stop ? [] : ['mousemove', 'mouseout', 'click', 'touchstart', 'touchmove'];
  if (stop) chart.setActiveElements([]);
  if (chart.options.plugins?.tooltip) chart.options.plugins.tooltip.enabled = !stop;
  chart.update('none');
};

const getDate = (p: [number, number, number, number]) => Date.UTC(p[0], p[1], p[2]);
