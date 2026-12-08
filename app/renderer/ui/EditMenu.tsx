import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { cx } from './cx.ts';
import { usePopover } from './popover.ts';

/**
 * Edit: one skill opens straight away; a workflow's skills come as a menu, the entry first, each with its role.
 * `align`: the menu's edge that lines up with the button; left when the button sits at the left of its row.
 */
export function EditMenu({ skills, onSkill, align = 'right' }: { skills: { skill: string; role: string }[]; onSkill: (name: string) => void; align?: 'left' | 'right' }) {
  const popover = usePopover();
  const only = skills.length === 1 ? skills[0] : undefined;
  if (only) return <Button tone="ghost" size="sm" title={only.role} onClick={() => onSkill(only.skill)}>Edit {only.skill}</Button>;
  return (
    <details ref={popover} className="relative" data-testid="edit-menu">
      <summary className="no-drag flex h-7 cursor-pointer list-none items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-fog hover:bg-ink hover:text-bone [&::-webkit-details-marker]:hidden">Edit a skill<Icon name="chevron-down" /></summary>
      <div className={cx('absolute top-8 z-20', align === 'left' ? 'left-0' : 'right-0', 'max-h-96 w-96 overflow-auto rounded-xl border border-line-strong bg-panel p-1.5 shadow-2xl shadow-black')} role="group" aria-label="Edit a skill of the workflow">
        {skills.map((s) => (
          <button key={s.skill} type="button" onClick={() => onSkill(s.skill)} data-skill={s.skill}
            className="no-drag block w-full rounded-lg px-2 py-1.5 text-left hover:bg-ink focus-visible:bg-ink">
            <span className="block text-[13px] font-medium text-bone">{s.skill}</span>
            <span className="block text-xs text-grave">{s.role}</span>
          </button>
        ))}
      </div>
    </details>
  );
}
