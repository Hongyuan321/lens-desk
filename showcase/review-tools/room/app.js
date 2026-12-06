'use strict';
const $ = id => document.getElementById(id);
const key = 'course-review-room-v1';
const initial = { bookings: [
  { id: 'R01', title: '辩论赛彩排', room: '研讨室 A', start: '09:00', end: '10:00' },
  { id: 'R02', title: '校刊采访培训', room: '研讨室 A', start: '09:40', end: '10:20' },
  { id: 'R03', title: '志愿者签到培训', room: '研讨室 A', start: '10:20', end: '11:00' },
  { id: 'R04', title: '设备点检', room: '研讨室 B', start: '08:30', end: '09:30' }
], log: [] };
const rooms = ['研讨室 A', '研讨室 B'];
const form = $('move');
const show = booking => `${booking.room} ${booking.start}–${booking.end}`;
let state = CourseReview.load(key, initial);
let visibleBooking;
let choices = [];

function renderSelection() {
  visibleBooking = state.bookings.find(booking => booking.id === $('booking').value);
  for (const field of ['room', 'start', 'end']) form.elements[field].value = visibleBooking[field];
  choices = RoomReview.alternatives(state.bookings, visibleBooking.id, rooms);
  $('options').innerHTML = choices.length ? choices.map((slot, index) => `<button type="button" data-option="${index}">${CourseReview.esc(show(slot))}</button>`).join('') : '<span class="muted">暂无后续候选。可以手动填写其他时段。</span>';
}

function render(id) {
  const esc = CourseReview.esc;
  $('bookings').innerHTML = state.bookings.map(booking => `<li><strong>${esc(booking.id + ' ' + booking.title)}</strong><div class="muted">${esc(show(booking))}</div></li>`).join('');
  const conflicts = RoomReview.conflicts(state.bookings);
  $('conflicts').innerHTML = conflicts.map(([a, b]) => `<li><span class="badge warn">重叠</span> ${esc(a.id + ' 与 ' + b.id + ' · ' + a.room)}</li>`).join('') || '<li class="muted">当前预约无冲突。</li>';
  $('booking').innerHTML = state.bookings.map(booking => `<option value="${esc(booking.id)}">${esc(booking.id + ' ' + booking.title)}</option>`).join('');
  $('booking').value = id || conflicts[0]?.[1].id || state.bookings[0].id;
  $('history').innerHTML = CourseReview.history(state.log, entry => `${entry.before.id} ${show(entry.before)} 改为 ${show(entry.after)}`);
  $('download').disabled = !state.log.length;
  renderSelection();
}

$('room').innerHTML = rooms.map(room => `<option>${room}</option>`).join('');
$('booking').addEventListener('change', renderSelection);
$('options').addEventListener('click', event => {
  const button = event.target.closest('[data-option]');
  if (!button) return;
  const slot = choices[Number(button.dataset.option)];
  for (const field of ['room', 'start', 'end']) form.elements[field].value = slot[field];
});
form.addEventListener('submit', event => {
  event.preventDefault();
  try {
    const values = Object.fromEntries(new FormData(form));
    const fresh = CourseReview.load(key, initial);
    const before = fresh.bookings.find(booking => booking.id === visibleBooking.id);
    if (JSON.stringify(before) !== JSON.stringify(visibleBooking)) throw Error('这笔预约已有变动，请刷新后重新复核');
    const bookings = RoomReview.move(fresh.bookings, before.id, values, rooms);
    const after = bookings.find(booking => booking.id === before.id);
    const entry = CourseReview.record({ ...values, action: '批准调整', before, after });
    const next = { bookings, log: [...fresh.log, entry] };
    CourseReview.save(key, next);
    state = next;
    render(before.id);
    form.elements.reason.value = '';
    $('status').textContent = '已保存预约调整与复核依据。';
  } catch (error) { $('status').textContent = error.message; }
});
$('download').addEventListener('click', () => CourseReview.download('场地复核记录.json', JSON.stringify({ sample: true, records: CourseReview.load(key, initial).log }, null, 2)));
render();
