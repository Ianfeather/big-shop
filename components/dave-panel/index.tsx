import { createContext, MouseEvent, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import useAuth0 from '@hooks/use-auth';
import Button from '@components/button';
import DaveChat, { DaveMessage } from '@components/dave-chat';
import { daveTurn } from '../../lib/analytics/events';
import styles from './index.module.css';

interface DaveContextValue {
  openDave: () => void;
  // Goes up each time Dave finishes a turn. He writes to the Shopping List on
  // the server, so a page holding its own copy re-reads it when this changes.
  turns: number;
}

const DaveContext = createContext<DaveContextValue>({ openDave: () => {}, turns: 0 });

export const useDave = () => useContext(DaveContext);

const GREETING = "Hi! I'm Dave, your personal meal planning assistant. I can help you plan meals, suggest recipes from your collection, and create shopping lists. What would you like to cook this week?";

// Mounted once in pages/_app.tsx, above the pages, so the conversation (and an
// answer still on its way) survives closing the panel and moving between pages.
export const DaveProvider = ({ children }: { children: ReactNode }) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const { getAccessTokenSilently } = useAuth0();
  const [turns, setTurns] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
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

  const sendMessage = async (content: string) => {
    const conversation: DaveMessage[] = [
      ...messages,
      { id: Date.now(), role: 'user', content, timestamp: new Date() }
    ];
    setMessages(conversation);
    setIsLoading(true);

    const reply = (content: string) => setMessages(prev => [
      ...prev,
      { id: Date.now() + 1, role: 'assistant', content, timestamp: new Date() }
    ]);

    try {
      const token = await getAccessTokenSilently();
      const response = await fetch('/api/dave/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ messages: conversation })
      });
      const data = await response.json();
      if (!data?.message) throw new Error('Invalid response from Dave API');

      // Counted on an answer arriving, not on the question being sent: a turn
      // is an exchange, and a failed request is not one. No parameter carries
      // the message - #43's example question is "is Dave used more than three
      // months ago", which needs a count and nothing else.
      daveTurn();
      reply(data.message.content);
    } catch (error) {
      console.error('Error sending message:', error);
      reply("Sorry, I'm having trouble connecting right now. Please try again in a moment.");
    } finally {
      setIsLoading(false);
      // After a failure too: he may have changed the list before it.
      setTurns(count => count + 1);
    }
  };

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
          <DaveChat messages={messages} onSendMessage={sendMessage} isLoading={isLoading} />
        </div>
      </dialog>
    </DaveContext.Provider>
  );
};
