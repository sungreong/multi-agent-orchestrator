import { useState } from "react";

function read(key: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function useChatShortcuts(userId?: string) {
  const prefix = `chat.shortcuts.v1.${userId}.`;
  const [favorites, setFavorites] = useState(() => read(prefix + "favorites"));
  const [recent, setRecent] = useState(() => read(prefix + "recent"));

  function save(kind: "favorites" | "recent", ids: string[]) {
    if (!userId) return;
    if (kind === "favorites") setFavorites(ids);
    else setRecent(ids);
    try {
      localStorage.setItem(prefix + kind, JSON.stringify(ids));
    } catch {
      // Private browsing may allow only in-memory shortcuts.
    }
  }

  return {
    favorites, recent,
    toggleFavorite: (id: string) => save("favorites", favorites.includes(id)
      ? favorites.filter((value) => value !== id) : [id, ...favorites]),
    remember: (ids: string[]) => save("recent", [...new Set([...ids, ...recent])].slice(0, 10)),
  };
}
