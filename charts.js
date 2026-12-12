import { escapeHtml, timeOnly } from './utils.js';

export function renderHourlyChart(container, rows, onSelect, { nowHour, selectedTime, focus = false }) {
  const scoredRows = rows.filter(row => Number.isFinite(row.score));
  const restoreFocus = focus || container.contains(document.activeElement);
  const previousTime = container.querySelector('.hourly-bar[tabindex="0"]')?.dataset.time;
  if (!scoredRows.length) {
    container.innerHTML = '<p class="muted">표시할 시간대 데이터가 없습니다.</p>';
    if (restoreFocus) container.closest('details')?.querySelector('summary')?.focus({ preventScroll: true });
    return;
  }

  container.innerHTML = `<div class="hourly-bars">
    ${scoredRows.map(row => `<button type="button" class="hourly-bar" aria-pressed="false" tabindex="-1"
      data-time="${escapeHtml(row.time)}" aria-controls="hourlyDetail"
      aria-label="${escapeHtml(timeOnly(row.time))}, ${row.score}점, ${row.observed ? '최신 관측 반영' : '예보'}">
      <strong>${row.score}</strong>
      <span class="hourly-bar-fill${row.score >= 90 ? ' high-score' : ''}" style="--score:${row.score / 100}" aria-hidden="true"></span>
      <span>${escapeHtml(timeOnly(row.time))}</span>
    </button>`).join('')}
  </div>`;

  const buttons = [...container.querySelectorAll('.hourly-bar')];
  const saved = scoredRows.findIndex(row => row.time === selectedTime);
  const current = scoredRows.findIndex(row => row.time >= nowHour);
  let selectedIndex = saved >= 0 ? saved : current >= 0 ? current : buttons.length - 1;
  let displayedIndex = -1;

  function display(index, explicit = false) {
    if (index === displayedIndex && !explicit) return;
    buttons[displayedIndex]?.setAttribute('aria-pressed', 'false');
    buttons[index].setAttribute('aria-pressed', 'true');
    displayedIndex = index;
    onSelect(scoredRows[index], explicit);
  }

  function selectHour(index) {
    buttons[selectedIndex].tabIndex = -1;
    selectedIndex = index;
    const button = buttons[index];
    button.tabIndex = 0;
    button.focus({ preventScroll: true });
    if (button.offsetLeft < container.scrollLeft) container.scrollLeft = button.offsetLeft;
    else if (button.offsetLeft + button.offsetWidth > container.scrollLeft + container.clientWidth) {
      container.scrollLeft = button.offsetLeft + button.offsetWidth - container.clientWidth;
    }
    display(index, true);
  }

  buttons.forEach((button, index) => {
    button.addEventListener('click', () => selectHour(index));
    button.addEventListener('keydown', event => {
      const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: buttons.length - 1 }[event.key];
      if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      selectHour(Math.max(0, Math.min(buttons.length - 1, next)));
    });
    button.addEventListener('pointermove', event => {
      if (event.pointerType === 'mouse') display(index);
    });
  });
  container.firstElementChild.addEventListener('pointerleave', () => display(selectedIndex));

  const initial = buttons[selectedIndex];
  initial.tabIndex = 0;
  display(selectedIndex);
  if (restoreFocus) initial.focus({ preventScroll: true });
  if (focus || initial.dataset.time !== previousTime) {
    container.scrollLeft = Math.max(0, initial.offsetLeft + (initial.offsetWidth - container.clientWidth) / 2);
  }
}
