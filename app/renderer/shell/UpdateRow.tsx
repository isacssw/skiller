import { bridge } from '../bridge.ts';
import { Button, cx, WORDS } from '../ui/index.ts';
import { updateRow } from './update.logic.ts';
import { useAppUpdate } from './useAppUpdate.ts';

/** The app's version and update state, in Settings › General. The sidebar's card is `UpdateNotice`. */
export function UpdateRow() {
  const [view, setView] = useAppUpdate();
  if (!view) return null;
  const row = updateRow(view, WORDS);
  return (
    <div aria-label="App updates" className="space-y-1.5">
      <div className="text-[13px] font-medium text-bone">Skiller {view.current}</div>
      <div className={cx('text-xs leading-snug', row.tone === 'blood' ? 'text-blood-hot' : 'text-grave')}>{row.line}</div>
      {row.action ? <Button size="sm" tone={row.tone === 'blood' ? 'primary' : 'ghost'} onClick={() => { void bridge().appUpdate[row.action!.kind]().then(setView); }}>{row.action.label}</Button> : null}
    </div>
  );
}
