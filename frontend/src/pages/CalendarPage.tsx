import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock, MapPin, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, type CalendarEventItem } from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { useUiStore } from '@/stores/ui';

export function CalendarPage() {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [showAdd, setShowAdd] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEventItem | null>(null);

  const [title, setTitle] = useState('');
  const [dateStr, setDateStr] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [location, setLocation] = useState('');

  const load = async () => {
    const res = await api.listCalendarEvents().catch(() => ({ calendar_id: '', events: [] }));
    setEvents(res.events);
  };

  useEffect(() => {
    load();
  }, []);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDays = new Date(year, month, 0).getDate();
  const today = new Date();

  const totalCells = 42;
  const gridDays = Array.from({ length: totalCells }, (_, idx) => {
    const offset = idx - firstDay + 1;
    if (offset <= 0) {
      return { day: prevMonthDays + offset, inMonth: false, date: new Date(year, month - 1, prevMonthDays + offset) };
    }
    if (offset > daysInMonth) {
      return { day: offset - daysInMonth, inMonth: false, date: new Date(year, month + 1, offset - daysInMonth) };
    }
    return { day: offset, inMonth: true, date: new Date(year, month, offset) };
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const startTs = Math.floor(new Date(`${dateStr}T${startTime}:00`).getTime() / 1000);
    const endTs = Math.floor(new Date(`${dateStr}T${endTime}:00`).getTime() / 1000);
    await api.createCalendarEvent({
      title: title.trim(),
      location: location.trim(),
      start_at: startTs,
      end_at: Math.max(startTs + 1800, endTs),
    });
    setTitle('');
    setLocation('');
    setShowAdd(false);
    toast.success(isZh ? '日程已创建' : 'Event created');
    await load();
  };

  const weekdayLabels = isZh
    ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
    : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const miniWeekdays = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Top Navbar matching 13_calendar.png */}
      <nav className="flex shrink-0 items-center justify-between px-4 pt-3 pb-2 md:px-5">
        <div className="flex items-center gap-1">
          <span className="min-w-fit px-1 text-sm font-normal text-gray-900 dark:text-white">
            {cursor.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
          </span>
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            className="rounded-lg p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-850"
          >
            <ChevronLeft className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            className="rounded-lg p-1 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-850"
          >
            <ChevronRight className="size-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const d = new Date();
              setCursor(new Date(d.getFullYear(), d.getMonth(), 1));
            }}
            className="rounded-full px-2.5 py-1 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-800 dark:hover:bg-gray-850 dark:hover:text-white"
          >
            {isZh ? '今天' : 'Today'}
          </button>
          <button
            type="button"
            onClick={() => {
              setDateStr(new Date().toISOString().slice(0, 10));
              setShowAdd(true);
            }}
            className="rounded-full bg-gray-50 px-3 py-1 text-xs text-gray-900 ring-1 ring-gray-200 transition hover:bg-gray-100 dark:bg-gray-850 dark:text-gray-100 dark:ring-gray-800"
          >
            {isZh ? '创建' : 'Create'}
          </button>
        </div>
      </nav>

      {/* Main 2-column layout matching 13_calendar.png */}
      <div className="flex min-h-0 flex-1">
        {/* Left Mini-Calendar + Calendars Sidebar */}
        <aside className="hidden w-56 shrink-0 flex-col overflow-y-auto pr-3 pl-4 pt-2 md:flex">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-xs font-medium text-gray-800 dark:text-gray-200">
              {cursor.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
            </span>
            <div className="flex items-center gap-0.5 text-gray-400">
              <button
                type="button"
                onClick={() => setCursor(new Date(year, month - 1, 1))}
                className="rounded p-0.5 hover:bg-gray-100"
              >
                <ChevronLeft className="size-3" />
              </button>
              <button
                type="button"
                onClick={() => setCursor(new Date(year, month + 1, 1))}
                className="rounded p-0.5 hover:bg-gray-100"
              >
                <ChevronRight className="size-3" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-y-1 text-center text-[10px] text-gray-400">
            {miniWeekdays.map((w, i) => (
              <div key={i} className="py-0.5">
                {w}
              </div>
            ))}
            {gridDays.map((cell, i) => {
              const isToday =
                cell.date.getFullYear() === today.getFullYear() &&
                cell.date.getMonth() === today.getMonth() &&
                cell.date.getDate() === today.getDate();
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    const iso = `${cell.date.getFullYear()}-${String(cell.date.getMonth() + 1).padStart(2, '0')}-${String(cell.date.getDate()).padStart(2, '0')}`;
                    setDateStr(iso);
                    setShowAdd(true);
                  }}
                  className={`mx-auto flex size-6 items-center justify-center rounded-full text-[11px] transition ${
                    isToday
                      ? 'bg-[#0e385f] font-medium text-white dark:bg-[#2a689e]'
                      : cell.inMonth
                        ? 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-850'
                        : 'text-gray-300 dark:text-gray-600'
                  }`}
                >
                  {cell.day}
                </button>
              );
            })}
          </div>

          <div className="mt-6 space-y-2 px-1">
            <div className="flex items-center justify-between text-xs text-gray-400">
              <span>{isZh ? '日程' : 'Calendars'}</span>
              <button
                type="button"
                onClick={() => setShowAdd(true)}
                className="rounded p-0.5 hover:bg-gray-100 hover:text-gray-700"
              >
                <Plus className="size-3" />
              </button>
            </div>
            <div className="space-y-1.5 text-xs text-gray-700 dark:text-gray-300">
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full bg-blue-500" />
                <span>Personal</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="size-2.5 rounded-full bg-purple-500" />
                <span>Scheduled Tasks</span>
              </div>
            </div>
          </div>
        </aside>

        {/* Right Seamless Hairline Month Grid matching 13_calendar.png */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden pr-3 pb-3">
          <div className="grid shrink-0 grid-cols-7 pb-1.5 text-[11px] text-gray-400">
            {weekdayLabels.map((d) => (
              <div key={d} className="px-2">
                {d}
              </div>
            ))}
          </div>

          <div className="grid flex-1 grid-cols-7 grid-rows-6 overflow-hidden rounded-xl border border-black/[0.05] dark:border-white/[0.06]">
            {gridDays.map((cell, idx) => {
              const dayStart = Math.floor(
                new Date(cell.date.getFullYear(), cell.date.getMonth(), cell.date.getDate()).getTime() / 1000
              );
              const dayEnd = dayStart + 86400;
              const dayEvents = events.filter((e) => e.start_at >= dayStart && e.start_at < dayEnd);
              const isToday =
                cell.date.getFullYear() === today.getFullYear() &&
                cell.date.getMonth() === today.getMonth() &&
                cell.date.getDate() === today.getDate();
              const isoDate = `${cell.date.getFullYear()}-${String(cell.date.getMonth() + 1).padStart(2, '0')}-${String(cell.date.getDate()).padStart(2, '0')}`;

              return (
                <div
                  key={idx}
                  onClick={() => {
                    setDateStr(isoDate);
                    setShowAdd(true);
                  }}
                  className="cursor-pointer overflow-hidden border-r border-b border-black/[0.04] p-1.5 transition hover:bg-gray-50/50 dark:border-white/[0.05] dark:hover:bg-white/[0.02]"
                >
                  <div className="mb-1">
                    <span
                      className={`inline-flex size-6 items-center justify-center rounded-full text-xs ${
                        isToday
                          ? 'bg-[#0e385f] font-medium text-white dark:bg-[#2a689e]'
                          : cell.inMonth
                            ? 'text-gray-700 dark:text-gray-300'
                            : 'text-gray-300 dark:text-gray-600'
                      }`}
                    >
                      {cell.day}
                    </span>
                  </div>
                  <div className="space-y-0.5">
                    {dayEvents.slice(0, 3).map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedEvent(ev);
                        }}
                        className="flex w-full items-center gap-1.5 truncate rounded px-1 py-0.5 text-left text-[11px] text-gray-600 hover:bg-black/[0.04] dark:text-gray-300 dark:hover:bg-white/[0.06]"
                      >
                        <span className="size-1.5 shrink-0 rounded-full bg-purple-400" />
                        <span className="shrink-0 tabular-nums text-gray-400">
                          {new Date(ev.start_at * 1000).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <span className="truncate">{ev.title}</span>
                      </button>
                    ))}
                    {dayEvents.length > 3 && (
                      <div className="px-1 text-[10px] text-gray-400">
                        {isZh ? `还有 ${dayEvents.length - 3} 个` : `+${dayEvents.length - 3} more`}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Create Event Modal */}
      <Modal
        open={showAdd}
        onClose={() => setShowAdd(false)}
        title={isZh ? '新建日程' : 'New Calendar Event'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCreate} className="space-y-3 py-1">
          <input
            required
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={isZh ? '日程标题' : 'Event title'}
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-sm outline-none"
          />
          <div className="grid grid-cols-3 gap-2">
            <input
              type="date"
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
            />
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
            />
            <input
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2 text-xs outline-none"
            />
          </div>
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder={isZh ? '地点或会议链接' : 'Location or meeting link'}
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryPillButton type="button" onClick={() => setShowAdd(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit">{isZh ? '保存' : 'Save'}</PrimaryPillButton>
          </div>
        </form>
      </Modal>

      {/* Event Detail Modal */}
      <Modal
        open={Boolean(selectedEvent)}
        onClose={() => setSelectedEvent(null)}
        title={selectedEvent?.title}
        maxWidthClass="max-w-sm"
      >
        {selectedEvent && (
          <div className="space-y-3 py-1 text-xs text-gray-600 dark:text-gray-300">
            <div className="flex items-center gap-2">
              <Clock className="size-3.5 text-gray-400" />
              <span>
                {new Date(selectedEvent.start_at * 1000).toLocaleString()} —{' '}
                {new Date(selectedEvent.end_at * 1000).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
            {selectedEvent.location && (
              <div className="flex items-center gap-2">
                <MapPin className="size-3.5 text-gray-400" />
                <span>{selectedEvent.location}</span>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-3">
              <SecondaryPillButton
                type="button"
                onClick={async () => {
                  await api.deleteCalendarEvent(selectedEvent.id);
                  setSelectedEvent(null);
                  await load();
                }}
                className="text-red-600"
              >
                <Trash2 className="size-3.5" />
                <span>{isZh ? '删除' : 'Delete'}</span>
              </SecondaryPillButton>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
