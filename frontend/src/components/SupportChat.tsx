import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, X, LifeBuoy } from 'lucide-react';
import { api } from '../lib/api';
import type { ChatResult } from '../lib/types';

interface Msg { from: 'bot' | 'user'; text: string; suggestions?: string[]; ticketId?: string | null }

export function SupportChat({ orderId }: { orderId?: string | null }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([
    { from: 'bot', text: 'Hi! I’m Tomato, your live assistant. Ask about order status, ETA, payments, cancellations or the menu.' },
  ]);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, open]);

  async function send(message: string) {
    const trimmed = message.trim();
    if (!trimmed || busy) return;
    setMessages((m) => [...m, { from: 'user', text: trimmed }]);
    setText('');
    setBusy(true);
    try {
      const res: ChatResult = await api.chat(trimmed, orderId);
      setMessages((m) => [...m, {
        from: 'bot', text: res.reply, suggestions: res.suggestions,
        ticketId: res.escalated ? res.ticket_id : undefined,
      }]);
    } catch (e: any) {
      setMessages((m) => [...m, { from: 'bot', text: `Sorry, I couldn’t reach support: ${e.message}` }]);
    } finally { setBusy(false); }
  }

  return (
    <>
      <button className="support-fab" onClick={() => setOpen((o) => !o)} aria-label="Open support">
        <MessageCircle size={20} /> <span>Support</span>
      </button>
      {open && (
        <aside className="support-panel">
          <div className="support-head">
            <div className="support-title"><LifeBuoy size={18} /> Tomato Assistant</div>
            <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close"><X size={18} /></button>
          </div>
          <div className="support-body">
            {messages.map((m, i) => (
              <div key={i} className={`bubble ${m.from}`}>
                <p>{m.text}</p>
                {m.ticketId && <span className="ticket-ref mono">Ticket {m.ticketId}</span>}
                {m.suggestions && m.suggestions.length > 0 && (
                  <div className="suggestions">
                    {m.suggestions.map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}
                  </div>
                )}
              </div>
            ))}
            {busy && <div className="bubble bot"><p className="typing">Thinking…</p></div>}
            <div ref={endRef} />
          </div>
          <form className="support-input" onSubmit={(e) => { e.preventDefault(); send(text); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask anything about your delivery…" />
            <button type="submit" disabled={busy || !text.trim()} aria-label="Send"><Send size={16} /></button>
          </form>
        </aside>
      )}
    </>
  );
}
