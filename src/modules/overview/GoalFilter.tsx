// The goal filter next to the department filter: الكل / ليدز / محادثات / تطبيق, kept in the address (?goal=).
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { GOAL_KEYS, type GoalKey, goalFilterName } from './goal';
import { T } from './lang';

export function GoalFilter({ value, onChange, className = 'w-36' }: { value: GoalKey; onChange: (key: GoalKey) => void; className?: string }) {
  return (
    <Select value={value} onValueChange={v => onChange(v as GoalKey)}>
      <SelectTrigger size="sm" className={className} aria-label={T('الهدف', 'Goal')}><SelectValue /></SelectTrigger>
      <SelectContent>
        {GOAL_KEYS.map(k => <SelectItem key={k} value={k}>{goalFilterName(k)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
