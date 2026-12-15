import { bridge } from '../bridge.ts';
import { Button, cx, WORDS } from '../ui/index.ts';
import { updateRow } from './update.logic.ts';
import { useAppUpdate } from './useAppUpdate.ts';

/** The app's version and update state, in Settings › General. The sidebar's card is `UpdateNotice`. */
export function UpdateRow() {
  const [view, setView] = useAppUpdate();
  if (!view) return null;
  const row = updateRow(view, WORDS);
  const { action } = row;
  return (
    <div aria-label="App updates" className="space-y-1.5">
      <div className="text-[13px] font-medium text-bone">Skiller {view.current}</div>
      <div className={cx('text-xs leading-snug', row.tone === 'blood' ? 'text-blood-hot' : 'text-grave')}>{row.line}</div>
      {action ? <Button size="sm" tone={row.tone === 'blood' ? 'primary' : 'ghost'} onClick={() => { void bridge().appUpdate[action.kind]().then(setView); }}>{action.label}</Button> : null}
    </div>
  );
}
