'use strict';
const RoomReview = (() => {
  const rooms = ['研讨室 A', '研讨室 B'];
  const sampleBookings = () => [
    { id: 'R01', title: '辩论赛彩排', room: '研讨室 A', start: '09:00', end: '10:00' },
    { id: 'R02', title: '校刊采访培训', room: '研讨室 A', start: '09:40', end: '10:20' },
    { id: 'R03', title: '志愿者签到培训', room: '研讨室 A', start: '10:20', end: '11:00' },
    { id: 'R04', title: '设备点检', room: '研讨室 B', start: '08:30', end: '09:30' }
  ];
  function minutes(time) {
    if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('时间须为有效的 HH:mm');
    return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  }

  function clock(value) {
    return [Math.floor(value / 60), value % 60].map(part => String(part).padStart(2, '0')).join(':');
  }

  function clashes(a, b) {
    return a.room === b.room && a.start < b.end && b.start < a.end;
  }

  function conflicts(bookings) {
    return bookings.flatMap((a, index) => bookings.slice(index + 1).filter(b => clashes(a, b)).map(b => [a, b]));
  }

  function alternatives(bookings, id, rooms) {
    const original = bookings.find(booking => booking.id === id);
    if (!original) return [];
    const others = bookings.filter(booking => booking.id !== id);
    const duration = minutes(original.end) - minutes(original.start);
    const options = [];
    for (let start = minutes(original.start); start + duration <= 21 * 60 && options.length < 4; start += 10) {
      for (const room of rooms) {
        const slot = { room, start: clock(start), end: clock(start + duration) };
        if (options.length < 4 && (room !== original.room || slot.start !== original.start) && !others.some(booking => clashes(slot, booking))) options.push(slot);
      }
    }
    return options;
  }

  function move(bookings, id, slot, rooms) {
    const original = bookings.find(booking => booking.id === id);
    if (!original || !rooms.includes(slot.room)) throw Error('请选择有效的预约和场地');
    const start = minutes(slot.start);
    const end = minutes(slot.end);
    if (start < 8 * 60 || end > 21 * 60 || end <= start) throw Error('预约须在 08:00 至 21:00，结束时间须晚于开始时间');
    if (end - start !== minutes(original.end) - minutes(original.start)) throw Error('调整后请保留原预约时长');
    if (slot.room === original.room && slot.start === original.start) throw Error('请选择不同的时段或场地');
    const updated = { ...original, room: slot.room, start: slot.start, end: slot.end };
    if (bookings.some(booking => booking.id !== id && clashes(updated, booking))) throw Error('新安排和其他预约重叠');
    return bookings.map(booking => booking.id === id ? updated : booking);
  }

  return { rooms, sampleBookings, conflicts, alternatives, move };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = RoomReview;
