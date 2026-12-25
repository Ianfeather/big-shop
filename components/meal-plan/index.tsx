import Button from '@components/button';
import { chosenOption, mealPeople, type MealPlan } from '../../lib/dave/types';
import styles from './index.module.css';

interface MealPlanCardProps {
  plan: MealPlan;
  // Leave both out for a plan that a later one has replaced.
  onSwap?: (meal: number) => void;
  onAdd?: () => void;
  disabled?: boolean;
}

const MealPlanCard = ({ plan, onSwap, onAdd, disabled = false }: MealPlanCardProps) => (
  <section className={styles.card} aria-label="Meal plan">
    <ul className={styles.meals}>
      {plan.meals.map((meal, index) => {
        const { name } = chosenOption(meal);
        return (
          <li key={index} className={styles.meal}>
            {meal.day && <span className={styles.day}>{meal.day}</span>}
            <div className={styles.recipe}>
              <span aria-live="polite">{name}</span>
              <span className={styles.people}>for {mealPeople(meal)}</span>
            </div>
            {onSwap && !plan.added && meal.options.length > 1 && (
              <Button type="button" aria-label={`Swap ${name}`} disabled={disabled} onClick={() => onSwap(index)}>
                Swap
              </Button>
            )}
          </li>
        );
      })}
    </ul>
    {plan.added && <p className={styles.added}>On your shopping list</p>}
    {onAdd && !plan.added && (
      <Button type="button" style="primary" outline={false} disabled={disabled} onClick={onAdd}>
        Add to list
      </Button>
    )}
  </section>
);

export default MealPlanCard;
