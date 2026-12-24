import styles from './index.module.css';

interface SourceTabsProps<Id extends string> {
  tabs: { id: Id; label: string }[];
  // null while nothing has been chosen yet.
  selected: Id | null;
  onSelect: (id: Id) => void;
  className?: string;
}

// The pills that pick an Import Source.
const SourceTabs = <Id extends string>({ tabs, selected, onSelect, className = '' }: SourceTabsProps<Id>) => (
  <div className={`${styles.tabs} ${className}`}>
    { tabs.map(({ id, label }) => (
      <button
        key={id}
        type="button"
        aria-pressed={selected === id}
        className={`${styles.tab} ${selected === id ? styles.active : ''}`}
        onClick={() => onSelect(id)}
      >
        {label}
      </button>
    ))}
  </div>
);

export default SourceTabs;
