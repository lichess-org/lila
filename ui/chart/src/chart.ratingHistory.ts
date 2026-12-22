import 'chartjs-adapter-dayjs-4';
import {
  type ChartDataset,
  type ChartEvent,
  type Point,
  type ChartConfiguration,
  type PointStyle,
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
import { create as createSlider, type Options, PipsMode } from 'nouislider';

import { memoize } from 'lib';
import { perfName } from 'lib/game/perf';
import { pubsub } from 'lib/pubsub';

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

type TimeButton = 'all' | '1y' | 'YTD' | '6m' | '3m' | '1m';

type RatingDataset = ChartDataset<'line'> & { baseColor: string; perfKey: PerfOrPuzzle };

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

  const canDim = allData.ds.length > 1;
  let hoveredLine: number | undefined;
  const applyDimming = (c: Chart<'line'>) => {
    c.data.datasets.forEach((ds, i) => {
      const base = (ds as RatingDataset).baseColor;
      const color = hoveredLine === undefined || i === hoveredLine ? base : `${base}40`;
      ds.borderColor = color;
      ds.backgroundColor = color;
    });
  };
  const setHoveredLine = (c: Chart<'line'>, line: number | undefined) => {
    if (line === hoveredLine) return;
    hoveredLine = line;
    applyDimming(c);
    c.update('none');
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
      ...(canDim
        ? {
            onHover: (e: ChartEvent, _elements, c) =>
              setHoveredLine(
                c as Chart<'line'>,
                e.type !== 'mouseout' && e.x !== null && e.y !== null
                  ? nearestLine(c as Chart<'line'>, e.x, e.y)
                  : undefined,
              ),
          }
        : {}),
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
            onPan: () => pubsub.emit('chart.panning'),
            onPanComplete: ctx => {
              toggleEvents(ctx.chart as Chart<'line'>, false);
              $el.removeClass('panning');
            },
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
  if (canDim) {
    $('.sub-ratings a[data-perf]')
      .on('mouseenter', function (this: HTMLAnchorElement) {
        const index = chart.data.datasets.findIndex(
          ds => (ds as RatingDataset).perfKey === this.dataset.perf,
        );
        setHoveredLine(chart, index === -1 ? undefined : index);
      })
      .on('mouseleave', () => setHoveredLine(chart, undefined));
  }
  const handlesSlider = $('#time-range-slider')[0];
  let yearPips = [];
  for (let i = startDate; i.isBefore(endDate); i = i.add(1, 'd')) {
    if (i.date() === 1 && i.month() === 0) yearPips.push(i);
  }
  if (yearPips.length >= 7) yearPips = yearPips.filter((_, i) => i % 2 === 0);
  const opts: Options = {
    start: [initial.valueOf(), endDate.valueOf()],
    connect: true,
    margin: 1000 * 60 * 60 * 24 * 7,
    direction: 'ltr',
    behaviour: 'drag',
    step: oneDay * 7,
    range: {
      min: startDate.valueOf(),
      max: endDate.valueOf(),
    },
    pips: {
      mode: PipsMode.Values,
      values: yearPips.map(y => y.valueOf()),
      filter: (val, tpe) => (tpe === 1 ? val : -1),
      format: {
        to: val => dayjs.utc(val).format('YYYY'),
      },
    },
  };
  if (handlesSlider) {
    const slider = createSlider(handlesSlider, opts);
    const slide = (values: (number | string)[]) => {
      $('.time-selector-buttons button').removeClass('active');
      if ($el.hasClass('panning')) return;
      const [min, max] = values.map(Number);
      // Downsample data for ranges > 2 years. For performance as well as aesthetics.
      const yearDiff = (max: number, min: number) => dayjs.utc(max).diff(min, 'year');
      const chartYear = yearDiff(chart.scales.x.max, chart.scales.x.min);
      const sliderYear = yearDiff(max, min);
      if (Math.abs(chartYear - sliderYear) >= 1) {
        zoomedOut = sliderYear >= 2;
        const newDs = zoomedOut ? (sliderYear >= 4 ? biweeklyData.ds : weeklyData.ds) : allData.ds;
        if (newDs !== chart.data.datasets) {
          chart.data.datasets = newDs;
          if (canDim) applyDimming(chart);
        }
        chart.update('none');
      }
      if (chart.scales.x.min !== min || chart.scales.x.max !== max) chart.zoomScale('x', { min, max });
    };
    slider.on('update', slide);
    // Disable events while dragging for a slight performance boost
    slider.on('start', () => toggleEvents(chart, true));
    slider.on('end', () => toggleEvents(chart, false));
    pubsub.on('chart.panning', () => {
      slider.set([chart.scales.x.min, chart.scales.x.max], false, true);
    });
    $el[0]!.style.touchAction = 'pan-y';
    const activeIfDuration = (d: duration.Duration) => (initial.isSame(endDate.subtract(d)) ? 'active' : '');
    const timeBtn = (b: { t: TimeButton; duration: duration.Duration }) =>
      `<button class = "btn-rack__btn ${activeIfDuration(b.duration)}">${b.t}</button>`;

    const buttons: { t: TimeButton; duration: duration.Duration }[] = [
      { t: '1m', duration: dayjs.duration(1, 'months') },
      { t: '3m', duration: dayjs.duration(3, 'months') },
      { t: '6m', duration: dayjs.duration(6, 'months') },
      { t: 'YTD', duration: dayjs.duration(endDate.dayOfYear(), 'd') },
      { t: '1y', duration: dayjs.duration(1, 'y') },
      { t: 'all', duration: dayjs.duration(endDate.diff(startDate, 'd'), 'd') },
    ];
    const btnClick = (min: number) => {
      $('.time-selector-buttons .button').removeClass('active');
      slider.set([min, endDate.valueOf()]);
      chart.zoomScale('x', { min, max: endDate.valueOf() });
    };
    $('.time-selector-buttons')
      .html(
        buttons
          .filter(b => startDate.isBefore(endDate.subtract(b.duration)) || b.t === 'all')
          .map(b => timeBtn(b))
          .join(''),
      )
      .on('mousedown', 'button', function (this: HTMLButtonElement) {
        const min = buttons.find(b => b.t === this.textContent);
        if (min) btnClick(Math.max(startDate.valueOf(), endDate.subtract(min.duration).valueOf()));
        this.classList.add('active');
      });
    chart.zoomScale('x', { min: initial.valueOf(), max: endDate.valueOf() });
  }
}

function makeDatasets(step: number, { data, singlePerfName }: Opts, singlePerfIndex: number) {
  const indexFilter = (_p: ChartPerf | PerfRatingHistory, i: number) =>
    !singlePerfName || i === singlePerfIndex;
  const minMax = (d: PerfRatingHistory) => [getDate(d.points[0]), getDate(d.points[d.points.length - 1])];
  const filteredData = data.filter(indexFilter);
  const dates = filteredData.filter(p => p.points.length).flatMap(minMax);
  let startDate = dayjs.utc(Math.min(...dates));
  let endDate = dayjs.utc(Math.max(...dates));
  const ds: RatingDataset[] = filteredData.map((serie, i) => {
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
      baseColor: perfStyle.color,
      perfKey: serie.name,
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

function nearestLine(chart: Chart<'line'>, px: number, py: number): number | undefined {
  let best: number | undefined;
  let bestDist = 8; // px distance from cursor to a line to count as hovering it
  chart.data.datasets.forEach((_, i) => {
    const pts = chart.getDatasetMeta(i).data as unknown as { x: number; y: number }[];
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k];
      const b = pts[k + 1] ?? a;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2)) : 0;
      const dist = Math.hypot(a.x + t * dx - px, a.y + t * dy - py);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
  });
  return best;
}

const toggleEvents = (chart: Chart<'line'>, stop: boolean) => {
  chart.options.events = stop ? [] : ['mousemove', 'mouseout', 'click', 'touchstart', 'touchmove'];
  if (stop) chart.setActiveElements([]);
  if (chart.options.plugins?.tooltip) chart.options.plugins.tooltip.enabled = !stop;
  chart.update('none');
};

const getDate = (p: [number, number, number, number]) => Date.UTC(p[0], p[1], p[2]);
