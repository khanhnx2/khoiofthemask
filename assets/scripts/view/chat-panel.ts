/**
 * The family chat box: a small HTML panel over the game (the family room only runs in the
 * browser build, and typing needs a real text field, which the game canvas does not have).
 */
import { CHAT_MAX_LENGTH, ChatLine } from '../logic/family-room';

export interface ChatSpeaker {
    name: string;
    /** CSS colour for the name. */
    color: string;
}

const STYLE = `
.family-chat { position: fixed; left: 50%; bottom: 0; transform: translateX(-50%); z-index: 20;
  width: min(96vw, 520px); height: min(50vh, 420px); display: flex; flex-direction: column;
  background: rgba(10, 14, 32, 0.95); border: 2px solid #3fd0c9; border-bottom: none;
  border-radius: 18px 18px 0 0; font: 16px system-ui, sans-serif; color: #f3f0e8; }
.family-chat header { display: flex; align-items: center; padding: 10px 14px; font-weight: 700; }
.family-chat header span { flex: 1; letter-spacing: 1px; }
.family-chat button { font: inherit; font-weight: 700; color: #f3f0e8; background: #2c3570;
  border: none; border-radius: 10px; padding: 8px 14px; cursor: pointer; }
.family-chat .lines { flex: 1; overflow-y: auto; padding: 4px 14px; }
.family-chat .line { margin: 4px 0; overflow-wrap: anywhere; }
.family-chat .line b { margin-right: 6px; }
.family-chat .line time { margin-left: 6px; font-size: 12px; opacity: 0.5; }
.family-chat .empty { opacity: 0.6; text-align: center; margin-top: 24px; }
.family-chat form { display: flex; gap: 8px; padding: 10px 14px calc(10px + env(safe-area-inset-bottom)); }
.family-chat input { flex: 1; min-width: 0; font: inherit; font-size: 16px; color: #f3f0e8;
  background: #1b2147; border: 1px solid #4a5596; border-radius: 10px; padding: 8px 10px; }
.family-chat form button { background: #2fae7c; }
`;

export class ChatPanel {
    private root: HTMLDivElement | null = null;
    private list: HTMLDivElement | null = null;
    private field: HTMLInputElement | null = null;

    constructor(
        private readonly who: (line: ChatLine) => ChatSpeaker,
        private readonly send: (text: string) => void,
        private readonly onClose: () => void,
    ) {}

    get isOpen(): boolean {
        return this.root !== null;
    }

    open(lines: readonly ChatLine[]): void {
        if (!this.root) this.build();
        this.list!.replaceChildren();
        if (lines.length === 0) this.list!.append(this.emptyNote());
        for (const line of lines) this.list!.append(this.lineEl(line));
        this.scrollToEnd();
    }

    add(line: ChatLine): void {
        if (!this.list) return;
        this.list.querySelector('.empty')?.remove();
        this.list.append(this.lineEl(line));
        this.scrollToEnd();
    }

    close(): void {
        if (!this.root) return;
        this.root.remove();
        this.root = this.list = this.field = null;
        this.onClose();
    }

    private build(): void {
        if (!document.getElementById('family-chat-style')) {
            const style = document.createElement('style');
            style.id = 'family-chat-style';
            style.textContent = STYLE;
            document.head.append(style);
        }
        const root = document.createElement('div');
        root.className = 'family-chat';
        const header = document.createElement('header');
        const title = document.createElement('span');
        title.textContent = 'TRÒ CHUYỆN';
        const close = document.createElement('button');
        close.type = 'button';
        close.textContent = 'ĐÓNG';
        close.onclick = () => this.close();
        header.append(title, close);

        const list = document.createElement('div');
        list.className = 'lines';

        const form = document.createElement('form');
        const field = document.createElement('input');
        field.maxLength = CHAT_MAX_LENGTH;
        field.placeholder = 'Nhắn cho cả nhà...';
        field.enterKeyHint = 'send';
        const submit = document.createElement('button');
        submit.type = 'submit';
        submit.textContent = 'GỬI';
        form.append(field, submit);
        form.onsubmit = (e) => {
            e.preventDefault();
            const text = field.value.trim();
            if (!text) return;
            this.send(text);
            field.value = '';
            field.focus();
        };

        root.append(header, list, form);
        document.body.append(root);
        this.root = root;
        this.list = list;
        this.field = field;
    }

    private lineEl(line: ChatLine): HTMLDivElement {
        const speaker = this.who(line);
        const el = document.createElement('div');
        el.className = 'line';
        const name = document.createElement('b');
        name.textContent = `${speaker.name}:`;
        name.style.color = speaker.color;
        const time = document.createElement('time');
        const at = new Date(line.at);
        time.textContent = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
        // textContent only: chat text is never parsed as HTML.
        el.append(name, document.createTextNode(line.text), time);
        return el;
    }

    private emptyNote(): HTMLDivElement {
        const el = document.createElement('div');
        el.className = 'empty';
        el.textContent = 'Chưa có tin nhắn nào. Nói gì đó với cả nhà đi!';
        return el;
    }

    private scrollToEnd(): void {
        if (this.list) this.list.scrollTop = this.list.scrollHeight;
    }
}
