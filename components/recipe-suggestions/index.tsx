import Button from '@components/button';
import type { RecipeSuggestion } from '../../lib/dave/types';
import styles from './index.module.css';

interface RecipeSuggestionsProps {
  suggestions: RecipeSuggestion[];
  onImport: () => void;
}

const RecipeSuggestions = ({ suggestions, onImport }: RecipeSuggestionsProps) => (
  <ul className={styles.card} aria-label="Recipes from the web">
    {suggestions.map(({ name, url, site, why }) => (
      <li key={url} className={styles.suggestion}>
        <div className={styles.recipe}>
          <a href={url} target="_blank" rel="noopener noreferrer">{name}</a>
          <span className={styles.site}>{site}</span>
          <p className={styles.why}>{why}</p>
        </div>
        <Button
          href={`/recipes/new?url=${encodeURIComponent(url)}`}
          // Next.js would otherwise load the page's code for each as it appears.
          prefetch={false}
          aria-label={`Import ${name}`}
          onClick={onImport}
        >
          Import
        </Button>
      </li>
    ))}
  </ul>
);

export default RecipeSuggestions;
