import Choice from '@components/choice';
import useTags from '@hooks/use-tags';
import styles from './index.module.css';

interface TagChoicesProps {
  selected: string[];
  onChange: (tags: string[]) => void;
}

// Every tag there is, to put on a Recipe.
const TagChoices = ({ selected, onChange }: TagChoicesProps) => (
  <div className={styles.choices}>
    {useTags().map((tag) => (
      <Choice
        key={tag}
        checked={selected.includes(tag)}
        onChange={(checked) => onChange(checked ? [...selected, tag] : selected.filter((other) => other !== tag))}
      >
        {tag}
      </Choice>
    ))}
  </div>
);

export default TagChoices;
