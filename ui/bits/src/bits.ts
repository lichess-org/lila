import { currentTheme } from 'lib/device';
import { wireFormValidation } from 'lib/form/validation';
import { pubsub } from 'lib/pubsub';
import { spinnerHtml } from 'lib/view';
import { text } from 'lib/xhr';

import { wireCropDialog } from './crop';
import flairPickerLoader from './flairPicker';

// avoid node_modules and pay attention to imports here. we don't want to force people
// to download the entire toastui editor library just to do some light form processing.

export function initModule(args: { fn: string } & any): void {
  switch (args.fn) {
    case 'autoForm':
      return autoForm(args);
    case 'colorizeYesNoTable':
      return colorizeYesNoTable();
    case 'contact':
      return contact();
    case 'dailyFeed':
      return dailyFeed();
    case 'embedReasonToggle':
      return embedReasonToggle();
    case 'eventCountdown':
      return eventCountdown();
    case 'faq':
      return faq();
    case 'importer':
      return importer();
    case 'pmAll':
      return pmAll();
    case 'relayForm':
      return relayForm();
    case 'setAssetInfo':
      return setAssetInfo();
    case 'streamerBits':
      return streamerBits();
    case 'thanksReport':
      return thanksReport();
    case 'titleRequest':
      return titleRequest();
    case 'validateEmail':
      return validateEmail();
    case 'emailErrorCheck':
      return emailErrorCheck();
    case 'appealTopicSelect':
      return appealTopicSelect();
    default:
      console.error('Unknown bits function', args.fn);
  }
}

function autoForm({ selector, ops }: { selector: string; ops: string }) {
  const el = document.querySelector<HTMLElement>(selector);
  const oplist = ops.split(' ');
  if (!el || oplist.length === 0) return;
  if (oplist.includes('focus')) el.focus();
  if (oplist.includes('begin')) (el as HTMLInputElement).setSelectionRange(0, 0);
}

function colorizeYesNoTable() {
  document.querySelectorAll('.slist td').forEach((td: HTMLElement) => {
    if (td.textContent === 'YES') td.style.color = 'green';
    else if (td.textContent === 'NO') td.style.color = 'red';
  });
}

function contact() {
  location.hash ||= '#help-root';
  contactEmail();
}

export function contactEmail(): void {
  $('a.contact-email-obfuscated').one('click', function (this: HTMLLinkElement) {
    $(this).html('...');
    setTimeout(() => {
      const address = atob(this.dataset.email!);
      $(this).html(address).attr('href', `mailto:${address}`);
    }, 300);
    return false;
  });
}

function dailyFeed() {
  $('.emoji-details').each(function (this: HTMLElement) {
    flairPickerLoader(this);
  });
}

function embedReasonToggle() {
  const el = document.getElementById('form3-reason') as HTMLSelectElement;
  el.addEventListener('change', () => {
    $('.report-reason')
      .addClass('none')
      .filter('.report-reason-' + el.value)
      .removeClass('none');
  });
}

const SECOND = 1000;
const MINUTE = SECOND * 60;
const HOUR = MINUTE * 60;
const DAY = HOUR * 24;

function eventCountdown() {
  $('.event .countdown').each(function () {
    if (!this.dataset.seconds) return;

    const $el = $(this);
    const seconds = parseInt(this.dataset.seconds) - 1;
    const target = Date.now() + seconds * 1000;

    const redraw = function () {
      const distance = target - Date.now();

      if (distance > 0) {
        $el.find('.days').text(Math.floor(distance / DAY).toString());
        $el.find('.hours').text(Math.floor((distance % DAY) / HOUR).toString());
        $el.find('.minutes').text(Math.floor((distance % HOUR) / MINUTE).toString());
        $el.find('.seconds').text(
          Math.floor((distance % MINUTE) / SECOND)
            .toString()
            .padStart(2, '0'),
        );
      } else {
        clearInterval(interval);
        site.reload();
      }
    };
    const interval = setInterval(redraw, SECOND);

    redraw();
  });
}

function faq() {
  if (location.hash) {
    const target = document.querySelector(location.hash);
    const details = target?.closest('details');
    if (details) {
      details.open = true;
    }
  }

  document.querySelectorAll('details > summary').forEach(summary => {
    summary.addEventListener('click', () => {
      const details = summary.closest('details');
      if (!details?.id) return;
      history.replaceState(null, '', `#${details.id}`);
    });
  });
}

function importer() {
  const $form: Cash = $('main.importer form');

  $form.on('submit', () => setTimeout(() => $form.html(spinnerHtml), 50));

  $form.find('input[type=file]').on('change', function (this: HTMLInputElement) {
    const file = this.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = e => $form.find('textarea').val(e.target?.result as string);
    reader.readAsText(file);
  });
}

function pmAll() {
  $('.copy-url-button').on('click', function (e) {
    $('#form3-message').val($('#form3-message').val() + e.target.dataset.copyurl + '\n');
  });
}

function relayForm() {
  wireCropDialog({
    aspectRatio: 2 / 1,
    post: { url: $('.relay-image-edit').attr('data-post-url')!, field: 'image' },
    selectClicks: $('.select-image, .drop-target'),
    selectDrags: $('.drop-target'),
  });

  const $source = $('#form3-syncSource');
  const showSource = () =>
    $('.relay-form__sync').each(function (this: HTMLElement) {
      this.classList.toggle('none', !this.classList.contains(`relay-form__sync-${$source.val()}`));
    });

  $source.on('change', showSource);
  showSource();
}

const githubRepoRoot = 'https://github.com/lichess-org/lila';

function setAssetInfo() {
  $('#asset-version-date').text(site.info.date);
  $('#asset-version-commit')
    .attr('href', githubRepoRoot + '/commits/' + site.info.commit)
    .attr('target', '_blank')
    .find('pre')
    .text(site.info.commit.slice(0, 7));
  $('#asset-version-upcoming')
    .attr('href', githubRepoRoot + '/compare/' + site.info.commit + '...master')
    .attr('target', '_blank')
    .find('pre')
    .text('...');
}

function streamerBits() {
  const updateTwitchChatTheme = () => {
    document
      .querySelectorAll<HTMLIFrameElement>('.streamer-chat iframe[src*="twitch.tv"]')
      .forEach(iframe => {
        const url = new URL(iframe.src);
        if (currentTheme() === 'dark') url.searchParams.set('darkpopout', '');
        else url.searchParams.delete('darkpopout');
        const src = url.toString();
        if (iframe.src !== src) iframe.src = src;
      });
  };

  updateTwitchChatTheme();
  pubsub.on('theme', updateTwitchChatTheme);

  $('.streamer-show').on('change', '.streamer-subscribe input', (e: Event) => {
    const target = e.target as HTMLInputElement;
    const action = target.dataset.action;
    if (action) {
      const url = new URL(action, location.href);
      url.searchParams.set('set', String(target.checked));
      text(url.pathname + url.search, { method: 'post' });
      url.searchParams.set('set', String(!target.checked));
      target.dataset.action = url.pathname + url.search;
    }
  });
}

function titleRequest() {
  $('.title-image-edit').each(function (this: HTMLElement) {
    wireCropDialog({
      post: { url: $(this).attr('data-post-url')!, field: 'image' },
      selectClicks: $(this).find('.drop-target'),
      selectDrags: $(this).find('.drop-target'),
    });
  });
}

function thanksReport() {
  const $button = $('button.report-block');
  $button.one('click', function () {
    $button.find('span').text('Blocking...');
    fetch($button.data('action'), { method: 'post' }).then(async res =>
      $button.find('span').text(res.ok ? 'Blocked!' : 'Block error'),
    );
  });
}

function validateEmail() {
  const email = document.getElementById('new-email') as HTMLInputElement;
  const currentError = 'This is already your current email.';
  email.setCustomValidity(currentError);
  email.addEventListener('input', function () {
    email.setCustomValidity(email.validity.patternMismatch ? currentError : '');
  });
  wireFormValidation(email.form!);
}

function emailErrorCheck() {
  const fetchError = async (backoff: number) => {
    const error = await text('/dev/email-error');
    if (error) {
      $('.email-confirm-banner')
        .addClass('error')
        .html(`<a href="/signup/check-your-email">We sent the email, but it was rejected.</a><code></code>`);
      $('.email-confirm-banner code').text(error);
    } else setTimeout(() => fetchError(backoff * 1.5), backoff);
  };
  fetchError(3000);
}
function appealTopicSelect() {
  $('.appeal-filters').on('change', function (this: HTMLSelectElement) {
    location.href = `/appeal/queue?topic=${this.value}`;
  });
}
