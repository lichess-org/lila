import {
  BarController,
  BarElement,
  Chart,
  type ChartDataset,
  type ChartConfiguration,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  type PointStyle,
  Tooltip,
} from 'chart.js';
import { COLORS } from 'chessops';

import { currentTheme, currentThemeVariant } from 'lib/device';
import { pubsub } from 'lib/pubsub';
import type { TreeNodeBase } from 'lib/tree/types';

import division from './division';
import {
  type MovePoint,
  blackFill,
  fontColor,
  fontFamily,
  maybeChart,
  plyLine,
  selectPly,
  tooltipBgColor,
  whiteFill,
  axisOpts,
  orangeAccent,
  glyphProperties,
  nodesWithGlyphByColor,
  analysisIsPartial,
} from './index';
import type { AnalyseData, Player, PlyChart } from './interface';

Chart.register(LineController, LinearScale, PointElement, LineElement, Tooltip, BarElement, BarController);

type PlotSeries = ByColor<MovePoint[]>;
type MovetimeDataset = ChartDataset<'line'> | ChartDataset<'bar', MovePoint[]>;

const logC = Math.pow(Math.log(3), 2);

export default async function (
  el: HTMLCanvasElement,
  data: AnalyseData,
  hunter: boolean,
): Promise<PlyChart | undefined> {
  const possibleChart = maybeChart(el);
  if (possibleChart) return possibleChart as PlyChart;

  const moveCentis = data.game.moveCentis;
  if (!moveCentis) return undefined; // imported games

  const moveSeries: PlotSeries = {
    white: [],
    black: [],
  };
  const totalSeries: PlotSeries = {
    white: [],
    black: [],
  };
  const tree = data.treeParts;
  const firstPly = tree[0].ply;

  const labels: { title: string; label: string[] }[] = Array.from({ length: firstPly + 1 }, () => ({
    title: '',
    label: [''],
  }));
  const blueLineColor = '#3893e8';
  const pointStyles: ByColor<PointStyle[]> = { white: [], black: [] };
  const pointRadius: ByColor<number[]> = { white: [], black: [] };
  const adviceHoverColors: ByColor<string[]> = { white: [], black: [] };

  const showTotal = !hunter;
  const isLightTheme = currentTheme() === 'light';
  const isTransparentTheme = currentThemeVariant() === 'transparent';

  const blurs = [toBlurArray(data.player), toBlurArray(data.opponent)];
  if (data.player.color === 'white') blurs.reverse();

  moveCentis.forEach((centis: number, x: number) => {
    const node = tree[x + 1];
    if (!tree[x]) return;
    const ply = node ? node.ply : tree[x].ply + 1;
    const san = node ? node.san : '-';
    // Current behaviour: Game-ending action is assigned to the next color
    // regardless of whether they made it or not
    // e.g. White makes a move and then immediately resigns

    const turn = (ply + 1) >> 1;
    const color = ply & 1;
    const colorName = color ? 'white' : 'black';

    const y = Math.pow(Math.log(0.005 * Math.min(centis, 12e4) + 3), 2) - logC;
    let title = turn + (color ? '. ' : '... ') + san;
    const movePoint: MovePoint = {
      x: node ? node.ply : tree[x].ply + 1,
      y: color ? y : -y,
    };

    if (blurs[color].shift() === '1') {
      pointStyles[colorName].push('rect');
      pointRadius[colorName].push(4.5);
      title += ' [blur]';
    } else {
      pointStyles[colorName].push('circle');
      pointRadius[colorName].push(0);
    }

    const properties = glyphProperties(node);
    if (properties.color) {
      adviceHoverColors[colorName].push(properties.color);
    }

    const seconds = (centis / 100).toFixed(centis >= 200 ? 1 : 2);
    const label = [i18n.site.nbSeconds(Number(seconds))];
    moveSeries[colorName].push(movePoint);

    let clock = node ? node.clock : undefined;
    if (clock === undefined) {
      if (data.game.status.name === 'outoftime') clock = 0;
      else if (data.clock) {
        const prevClock = tree[x - 1].clock;
        if (prevClock) clock = prevClock + data.clock.increment - centis;
      }
    }
    if (clock) {
      label.push(`${i18n.site.clock}: ${formatClock(clock)}`);
      totalSeries[colorName].push({
        x: node ? node.ply : tree[x].ply + 1,
        y: color ? clock : -clock,
      });
    }
    labels.push({ title, label });
  });

  const colorSeriesMax = (series: PlotSeries) =>
    Math.max(...COLORS.flatMap(color => series[color].map(point => Math.abs(point.y))));
  const totalSeriesMax = colorSeriesMax(totalSeries);
  const moveSeriesMax = colorSeriesMax(moveSeries);

  const lineBuilder = (series: PlotSeries, moveSeries: boolean): ChartDataset<'line'>[] =>
    COLORS.map(color => ({
      type: 'line',
      data: series[color].map(point => ({
        x: point.x,
        y: point.y / (moveSeries ? moveSeriesMax : totalSeriesMax),
      })),
      backgroundColor: color,
      borderColor: moveSeries && showTotal ? (color === 'white' ? '#838383' : '#3d3d3d') : blueLineColor,
      borderWidth: moveSeries && showTotal ? 1 : 1.5,
      pointHitRadius: moveSeries && showTotal ? 0 : 200,
      pointHoverBorderColor: blueLineColor,
      pointRadius: moveSeries && !showTotal ? pointRadius[color] : 0,
      pointHoverRadius: 5,
      pointStyle: moveSeries && !showTotal ? pointStyles[color] : undefined,
      fill: {
        target: 'origin',
        above: moveSeries ? whiteFill : 'rgb(153 153 153 / 0.3)',
        below: moveSeries ? blackFill : 'rgb(0 0 0 / 0.3)',
      },
      order: moveSeries ? 2 : 1,
      datalabels: { display: false },
    }));

  const moveSeriesSet: MovetimeDataset[] = showTotal
    ? COLORS.map(color => ({
        type: 'bar',
        data: moveSeries[color].map(point => ({ x: point.x, y: point.y / moveSeriesMax })),
        backgroundColor: color === 'black' ? (isLightTheme || !isTransparentTheme ? '#111' : '#333') : '#fff',
        hoverBackgroundColor:
          color === 'black' ? (isLightTheme || !isTransparentTheme ? '#222' : '#444') : undefined,
        grouped: false,
        categoryPercentage: 2,
        barPercentage: 1,
        order: 2,
        borderColor: color === 'white' ? '#838383' : isLightTheme ? '#616161' : '#888',
        borderWidth: 0.5,
        datalabels: { display: false },
      }))
    : lineBuilder(moveSeries, true);
  const divisionLines = division(data.game.division);
  const datasets: MovetimeDataset[] = [...moveSeriesSet];
  if (showTotal) datasets.push(...lineBuilder(totalSeries, false));
  datasets.push(plyLine(firstPly), ...divisionLines);

  const config: ChartConfiguration<'line' | 'bar'> = {
    type: 'bar',
    data: {
      labels,
      datasets: datasets as ChartDataset<'line' | 'bar'>[],
    },
    options: {
      maintainAspectRatio: false,
      responsive: true,
      animation: false,
      scales: axisOpts(
        firstPly + 1,
        // Omit game-ending action to sync acpl and movetime charts
        labels.length - (labels[labels.length - 1].title.includes('-') ? 1 : 0),
      ),
      plugins: {
        tooltip: {
          borderColor: getComputedStyle(el).getPropertyValue('--c-border').trim(),
          borderWidth: 1,
          backgroundColor: tooltipBgColor,
          caretPadding: 15,
          bodyColor: fontColor,
          titleColor: fontColor,
          titleFont: fontFamily(14, 'bold'),
          bodyFont: fontFamily(13),
          displayColors: false,
          callbacks: {
            title: items => {
              if (!items[0].parsed.x) return undefined;
              const index = items[0].dataset.label === 'bar' ? items[0].parsed.x * 2 : items[0].parsed.x;
              return index ? labels[index].title : '';
            },
            label: item => {
              if (!item.parsed.x) return undefined;
              const index = item.dataset.label === 'bar' ? item.parsed.x * 2 : item.parsed.x;
              return item.parsed.x ? labels[index].label : '';
            },
          },
        },
      },
      onClick(_event, elements, _chart) {
        let blackOffset = elements[0].datasetIndex & 1;
        if ((firstPly & 1) !== 0) blackOffset = blackOffset ^ 1;
        pubsub.emit('analysis.chart.click', elements[0].index * 2 + blackOffset);
      },
    },
  };

  if (moveCentis) addGameDuration(el, moveCentis);

  const movetimeChart = new Chart(el, config) as PlyChart;
  movetimeChart.selectPly = selectPly.bind(movetimeChart);
  pubsub.on('ply', movetimeChart.selectPly);
  pubsub.emit('ply.trigger');
  if (!analysisIsPartial(data)) {
    christmasTree(movetimeChart, data.treeParts, adviceHoverColors);
  }
  return movetimeChart;
}

const addGameDuration = (el: HTMLCanvasElement, moveCentis: number[]) => {
  const chart = $(el);
  let label = chart.next('.game-duration');
  if (!label.length) label = $('<div class="game-duration">').insertAfter(chart);
  const duration = moveCentis.reduce((s, v) => s + v, 0);
  label.text(i18n.site.duration + ' ' + formatClock(duration));
};

const toBlurArray = (player: Player) => (player.blurs?.bits ? player.blurs.bits.split('') : []);

const formatClock = (centis: number) => {
  let result = '';
  if (centis >= 60 * 60 * 100) result += Math.floor(centis / 60 / 6000) + ':';
  result +=
    Math.floor((centis % (60 * 6000)) / 6000)
      .toString()
      .padStart(2, '0') + ':';
  const secs = (centis % 6000) / 100;
  if (centis < 6000) result += secs.toFixed(2).padStart(5, '0');
  else result += Math.floor(secs).toString().padStart(2, '0');
  return result;
};

function christmasTree(chart: PlyChart, mainline: TreeNodeBase[], hoverColors: ByColor<string[]>) {
  $('div.advice-summary')
    .on('mouseenter', 'div.symbol', function (this: HTMLElement) {
      if (!chart.canvas.isConnected) return;
      const symbol = this.getAttribute('data-symbol');
      const color = this.getAttribute('data-color') === 'white' ? 'white' : 'black';
      if (symbol === '??' || symbol === '?!' || symbol === '?') {
        const points = nodesWithGlyphByColor(mainline, symbol, color).map(node => ({
          datasetIndex: COLORS.indexOf(color),
          index: Math.floor((node.ply - mainline[0].ply - 1) / 2),
        }));
        const movetimeDataset = chart.data.datasets[COLORS.indexOf(color)];
        movetimeDataset.hoverBackgroundColor = hoverColors[color];
        movetimeDataset.hoverBorderColor = hoverColors[color];
        chart.setActiveElements(points);
        chart.update('none');
      }
    })
    .on('mouseleave', 'div.symbol', function (this: HTMLElement) {
      if (!chart.canvas.isConnected) return;
      chart.setActiveElements([]);
      COLORS.forEach((_c, i) => {
        const dataset = chart.data.datasets[i];
        dataset.hoverBorderColor = orangeAccent;
        dataset.hoverBackgroundColor = undefined;
      });
      chart.update('none');
    });
}
