import { cx } from '../cx.ts';
import { Markdown } from '../Markdown.tsx';

/** An agent's reply: Markdown with no bubble. While it streams, each new block fades in once. */
export function AgentReply({ text, live, className }: { text: string; live?: boolean | undefined; className?: string }) {
  return <div className={cx('chat-agent selectable', className)} data-streaming={live || undefined}><Markdown text={text} className="chat-md" /></div>;
}
