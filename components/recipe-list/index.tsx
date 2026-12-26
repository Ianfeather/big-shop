import { ChangeEventHandler, useState } from 'react';
import { useRouter } from 'next/router'
import styles from './index.module.css';
import ListItem from '../sidebar-item';
import SidebarInput from '../sidebar-input';
import SidebarTagFilter from '../sidebar-tag-filter';
import PeopleStepper from '../people-stepper';
import SidebarHeading from '../sidebar-heading';
import Button from '@components/button';
import useRecipes from '@hooks/use-recipes';
import useTags from '@hooks/use-tags';
import useSimilarRecipes from '@hooks/use-similar-recipes';
import icons from '@components/svg';
import type { RecipeSummary } from '../../types/models';

interface RecipeListProps {
  handleRecipeSelect?: ChangeEventHandler<HTMLInputElement>;
  filterFn?: (recipe: RecipeSummary) => boolean;
  selectedIds?: Record<string, boolean>;
  // How many people each selected Recipe is being shopped for. A Recipe without
  // an entry gets no stepper: it is not on the list yet.
  people?: Record<string, number>;
  onPeopleChange?: (recipeId: number, people: number) => void;
  // The Shopping List's recipe picker (components/shopping-list/Recipes)
  // reuses this component for selection, not recipe management - it opts
  // out, since "Add new recipe" doesn't belong in that context.
  showAddButton?: boolean;
}

const RecipeList = ({ handleRecipeSelect, filterFn = () => true, selectedIds = {}, people = {}, onPeopleChange, showAddButton = true }: RecipeListProps) => {
  const router = useRouter()
  const [recipes] = useRecipes();
  const tags = useTags();
  let [sidebarFilter, setSidebarFilter] = useState('');
  let [tagsFilter, setTagsFilter] = useState<string[]>([]);

  const onClick: ChangeEventHandler<HTMLInputElement> = handleRecipeSelect || function (e) {
    e.preventDefault();
    router.push(`/recipes/${e.target.id}`)
  }

  // Tags combine with OR: a recipe matches if it has any of the selected tags.
  function toggleTagFilter(tag: string) {
    if (tag === '') {
      setTagsFilter([]);
      return;
    }
    setTagsFilter(current => (
      current.includes(tag) ? current.filter(t => t !== tag) : [...current, tag]
    ));
  }

  // Everything the page and the Tag filter leave in view. Recipe Search then
  // splits it in two: the Exact Matches, and the rest, which are the only
  // candidates for Similar Recipes - so no Recipe can appear in both, and a
  // Tag filter narrows both tranches alike.
  const inView = recipes
    .filter(filterFn)
    .filter(({ tags: recipeTags }) => {
      if (tagsFilter.length === 0) {
        return true;
      }
      // RecipeSummary.tags can be null (nullable in the OpenAPI schema, same
      // as Recipe.tags/ingredients elsewhere in this migration).
      return (recipeTags ?? []).some(tag => tagsFilter.includes(tag))
    });

  const search = sidebarFilter.toLowerCase();
  const exactMatches = inView.filter(({ name }) => name.toLowerCase().includes(search));
  const candidates = inView.filter(({ name }) => !name.toLowerCase().includes(search));
  const candidateIds = candidates.map(({ id }) => id);

  const similarMatches = useSimilarRecipes(sidebarFilter, candidateIds);
  // Mapped back through the candidates still on screen, in the server's
  // (most probable first) order: an answer that names a Recipe the User has
  // since filtered away shows nothing for it.
  const byId = new Map(candidates.map(recipe => [recipe.id, recipe]));
  const similarRecipes = similarMatches.flatMap(({ id }) => byId.get(id) ?? []);

  // Selected recipes float to the top, so a user building a shopping list can
  // see at a glance what they've already picked - within each tranche, so a
  // selection never pulls a Similar Recipe above the line.
  const pinSelected = (list: RecipeSummary[]) => [
    ...list.filter(({ id }) => selectedIds[id]),
    ...list.filter(({ id }) => !selectedIds[id])
  ];

  const renderItem = (recipe: RecipeSummary) => {
    const checked = !!selectedIds[recipe.id];
    return (
      // tags null -> undefined so ListItem's tags = [] default kicks in (JS
      // defaults only trigger on undefined, not null).
      <ListItem
        {...recipe}
        tags={recipe.tags ?? undefined}
        key={recipe.id}
        checked={checked}
        variant="panel"
        onClick={onClick}
        action={checked && onPeopleChange && people[recipe.id] && (
          <PeopleStepper label={`People for ${recipe.name}`} people={people[recipe.id]} onChange={n => onPeopleChange(recipe.id, n)} />
        )}
      />
    );
  };

  return (
    <div className={styles.panel}>
      { showAddButton && (
        <Button href="/recipes/new" style="primary" icon="plus" className={styles.addRecipeButton}>Add new recipe</Button>
      )}
      <div className={styles.filterRow}>
        <SidebarHeading className={styles.filterHeading}>Your recipes</SidebarHeading>
        <SidebarTagFilter onChange={toggleTagFilter} value={tagsFilter} tags={tags}/>
      </div>
      <SidebarInput icon={icons.search} placeholder="Search..." onChange={(e) => setSidebarFilter(e.target.value)} value={sidebarFilter} />
      <div className={styles.recipeList}>
        <ul>
          { pinSelected(exactMatches).map(renderItem) }
        </ul>
        {
          // Only ever added beneath the Exact Matches, never a placeholder
          // for them: no loading state, and nothing at all when there are
          // none. The rule separates the tranches, so with no Exact Matches
          // above it there is nothing to separate and only the caption shows.
          similarRecipes.length > 0 && (
            <section aria-labelledby="similar-recipes-heading" className={styles.similar}>
              { exactMatches.length > 0 && <hr className={styles.divider} /> }
              <SidebarHeading className={styles.similarHeading}>
                <span id="similar-recipes-heading">Similar recipes</span>
              </SidebarHeading>
              <ul>
                { pinSelected(similarRecipes).map(renderItem) }
              </ul>
            </section>
          )
        }
      </div>
    </div>
  )
}

export default RecipeList;
