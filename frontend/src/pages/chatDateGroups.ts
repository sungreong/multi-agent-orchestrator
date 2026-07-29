export type ChatDateMessage = {
  created_at?: string;
};

export type ChatDateGroup<T extends ChatDateMessage> = {
  key: string;
  label: string;
  isToday: boolean;
  items: Array<{
    message: T;
    index: number;
  }>;
};

export function groupMessagesByLocalDate<T extends ChatDateMessage>(
  messages: T[],
  now = new Date(),
): ChatDateGroup<T>[] {
  const todayKey = localDateKeyForDate(now);
  return messages.reduce<ChatDateGroup<T>[]>((groups, message, index) => {
    const key = localDateKey(message.created_at, now);
    const previous = groups[groups.length - 1];
    if (previous?.key === key) {
      previous.items.push({ message, index });
      return groups;
    }

    const isToday = key === todayKey;
    groups.push({
      key,
      label: formatChatDateLabel(key, isToday),
      isToday,
      items: [{ message, index }],
    });
    return groups;
  }, []);
}

export function localDateKey(value?: string, fallback = new Date()) {
  const parsed = value ? new Date(value) : fallback;
  return localDateKeyForDate(Number.isNaN(parsed.getTime()) ? fallback : parsed);
}

function localDateKeyForDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatChatDateLabel(key: string, isToday: boolean) {
  const [year, month, day] = key.split("-");
  const label = `${Number(year)}. ${Number(month)}. ${Number(day)}.`;
  return isToday ? `오늘 · ${label}` : label;
}
