import { X } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

type Props = { title: string; onClose: () => void; children: ReactNode };

export function ChatSidePanel({ title, onClose, children }: Props) {
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1280px)").matches);
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const media = window.matchMedia("(min-width: 1280px)");
    const resize = () => setWide(media.matches);
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);

  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    panel.showModal();
    return () => panel.close();
  }, [wide]);

  const style = "overflow-y-auto border-l border-slate-200 bg-[#fafaf8] p-4";
  if (wide) return <aside aria-label={title} className={style}>{children}</aside>;
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={onClose}
      className={`${style} fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-dvh w-[min(24rem,100vw)] max-w-full shadow-xl backdrop:bg-slate-900/35`}
    >
      <button className="button mb-3 h-11" onClick={onClose}><X size={14} /> 닫기</button>
      {children}
    </dialog>
  );
}
