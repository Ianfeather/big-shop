import { createContext, MouseEvent, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import useAuth0 from '@hooks/use-auth';
import Button from '@components/button';
import DaveChat, { DaveMessage } from '@components/dave-chat';
import { chosenOption, type ListStep } from '../../lib/dave/types';
import { daveTurn } from '../../lib/analytics/events';
import type { SearchResult } from '../../lib/dave/new-recipes';
import styles from './index.module.css';

interface DaveContextValue {
  openDave: () => void;
  // Goes up each time Dave finishes a turn. He writes to the Shopping List on
  // the server, so a page holding its own copy re-reads it when this changes.
  turns: number;
}

const DaveContext = createContext<DaveContextValue>({ openDave: () => {}, turns: 0 });

export const useDave = () => useContext(DaveContext);

const GREETING = "Hi! I'm Dave, your personal meal planning assistant. I can plan your week from your own recipes, find something to cook, look for new ideas online, and change your shopping list. Try \"plan five dinners\" or \"we've got onions, add milk\".";

const SEARCH_POLL_MS = 2000;
// Two minutes. A search usually takes 20 to 30 seconds.
const MAX_SEARCH_POLLS = 60;

// Mounted once in pages/_app.tsx, above the pages, so the conversation (and an
// answer still on its way) survives closing the panel and moving between pages.
export const DaveProvider = ({ children }: { children: ReactNode }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const { getAccessTokenSilently } = useAuth0();
  const [turns, setTurns] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [messages, setMessages] = useState<DaveMessage[]>(() => [
    { id: 1, role: 'assistant', content: GREETING, timestamp: new Date() }
  ]);

  const openDave = useCallback(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    // Not on a touch screen, where it would bring the keyboard up over the
    // conversation before anyone has read it.
    if (window.matchMedia('(hover: hover)').matches) {
      dialog.querySelector('textarea')?.focus();
    }
  }, []);

  // /dave was a page until this replaced it, and next.config.js redirects it to
  // /list?dave=open. The parameter is dropped so that a reload doesn't reopen it.
  const { pathname, query } = router;
  useEffect(() => {
    if (query.dave !== 'open') return;
    openDave();
    router.replace(pathname, undefined, { shallow: true });
  }, [query.dave]); // eslint-disable-line react-hooks/exhaustive-deps

  const addMessage = (message: Omit<DaveMessage, 'id' | 'timestamp'>) => setMessages(prev => [
    ...prev,
    { ...message, id: prev[prev.length - 1].id + 1, timestamp: new Date() }
  ]);

  const updateMessage = (id: number, change: Partial<DaveMessage>) => setMessages(prev =>
    prev.map(message => message.id === id ? { ...message, ...change } : message)
  );

  const post = async (path: string, body: unknown) => {
    const token = await getAccessTokenSilently();
    const response = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body)
    });
    return response.json();
  };

  // Everything that asks the server for something, one at a time.
  const whileLoading = async (request: () => Promise<void>, failure: string) => {
    setIsLoading(true);
    try {
      await request();
    } catch (error) {
      console.error('Dave request failed:', error);
      addMessage({ role: 'assistant', content: failure });
    } finally {
      setIsLoading(false);
      // After a failure too: he may have changed the list before it.
      setTurns(count => count + 1);
    }
  };

  // What to show for a search of the web that Dave started. It never throws: the
  // same message can hold a plan, or an Undo, that has to be shown either way.
  const searchOutcome = async (id: string, note: string): Promise<Pick<DaveMessage, 'content' | 'suggestions'>> => {
    setProgress('Searching the web. This can take half a minute.');
    try {
      for (let poll = 0; poll < MAX_SEARCH_POLLS; poll++) {
        await new Promise(resolve => setTimeout(resolve, SEARCH_POLL_MS));
        const result: SearchResult = await post('/api/dave/search', { id });
        if (result.status === 'searching') continue;
        if (result.status !== 'done') break;
        return result.suggestions.length
          ? { content: note, suggestions: result.suggestions }
          : { content: "I couldn't find any new recipes that Big Shop can import. Try asking for something a bit different." };
      }
    } catch (error) {
      console.error('Dave web search failed:', error);
    } finally {
      setProgress(null);
    }
    return { content: "Sorry, my search of the web didn't work. Please try again." };
  };

  const sendMessage = (content: string) => {
    addMessage({ role: 'user', content });
    const conversation = [...messages, { role: 'user', content }]
      .map(({ role, content, ...rest }) => ({
        role,
        content,
        plan: 'plan' in rest ? rest.plan : undefined,
        suggestions: 'suggestions' in rest ? rest.suggestions : undefined
      }));

    return whileLoading(async () => {
      const data = await post('/api/dave/chat', { messages: conversation });
      if (!data?.message) throw new Error('Invalid response from Dave API');

      // Counted on an answer arriving, not on the question being sent: a turn
      // is an exchange, and a failed request is not one. No parameter carries
      // the message - #43's example question is "is Dave used more than three
      // months ago", which needs a count and nothing else.
      daveTurn();
      const { content, plan, searchId, undo } = data.message;
      addMessage({ role: 'assistant', plan, undo, ...(searchId ? await searchOutcome(searchId, content) : { content }) });
    }, "Sorry, I'm having trouble connecting right now. Please try again in a moment.");
  };

  const applySteps = async (steps: ListStep[]): Promise<{ success: boolean; undo: ListStep[] }> => {
    const data = await post('/api/dave/apply', { steps });
    if (!Array.isArray(data?.undo)) throw new Error('Invalid response from Dave API');
    return data;
  };

  const swapMeal = ({ id, plan }: DaveMessage, index: number) => {
    if (!plan) return;
    const meals = plan.meals.map((meal, i) => i === index
      ? { ...meal, chosen: (meal.chosen + 1) % meal.options.length }
      : meal);
    updateMessage(id, { plan: { ...plan, meals } });
  };

  const addPlan = ({ id, plan }: DaveMessage) => whileLoading(async () => {
    if (!plan) return;
    const { success, undo } = await applySteps([{ name: 'create_shopping_list', arguments: {
      recipeIds: plan.meals.map(meal => chosenOption(meal).id),
      people: plan.meals.flatMap(meal => meal.people ? [{ recipeId: chosenOption(meal).id, people: meal.people }] : [])
    } }]);
    if (success) updateMessage(id, { plan: { ...plan, added: true } });
    addMessage({
      role: 'assistant',
      content: success ? "That's on your shopping list." : "I couldn't add all of that to your shopping list. Please try again.",
      undo: undo.length ? undo : undefined,
      addedPlan: id
    });
  }, "Sorry, I couldn't add that to your shopping list. Please try again.");

  const undoChange = ({ id, undo, addedPlan }: DaveMessage) => whileLoading(async () => {
    if (!undo) return;
    const { success } = await applySteps(undo);
    // Not offered twice, even if part of it failed: what did work would be
    // reversed again.
    setMessages(prev => prev.map(message => ({
      ...message,
      ...(message.id === id && { undo: undefined }),
      // The plan this took off the list can be added again.
      ...(message.plan && message.id === addedPlan && { plan: { ...message.plan, added: false } })
    })));
    addMessage({
      role: 'assistant',
      content: success ? "I've undone that." : "I couldn't undo all of that. Please check your shopping list."
    });
  }, "Sorry, I couldn't undo that. Please try again.");

  // The panel fills the dialog, so a click on the dialog itself is a click on
  // the backdrop.
  const closeOnBackdrop = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target === e.currentTarget) e.currentTarget.close();
  };

  const value = useMemo(() => ({ openDave, turns }), [openDave, turns]);

  return (
    <DaveContext.Provider value={value}>
      {children}
      <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="dave-title" onClick={closeOnBackdrop}>
        <div className={styles.panel}>
          <div className={styles.masthead}>
            <h2 id="dave-title" className={styles.title}>Chat with Dave</h2>
            <Button iconOnly icon="cross" type="button" aria-label="Close chat" onClick={() => dialogRef.current?.close()} />
          </div>
          <DaveChat
            messages={messages}
            onSendMessage={sendMessage}
            onSwapMeal={swapMeal}
            onAddPlan={addPlan}
            onUndo={undoChange}
            onLeave={() => dialogRef.current?.close()}
            isLoading={isLoading}
            progress={progress}
          />
        </div>
      </dialog>
    </DaveContext.Provider>
  );
};
