import OpenAI from 'openai';
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { NextApiRequest, NextApiResponse } from 'next';
import { availableTools, executeToolCall } from '../../../lib/dave/tools';
import { authenticateAccount } from '../../../lib/authenticate';
import { withTelemetry } from '../../../lib/telemetry/api-route';
import { recordAccount, recordError, recordWarning } from '../../../lib/telemetry/span';
import { recordTokenUsage } from '../../../lib/telemetry/metrics';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

// System prompt for Dave
const DAVE_SYSTEM_PROMPT = `You are Dave, a helpful and friendly meal planning assistant for the Big Shop recipe management app.

Your capabilities:
- Help users plan weekly meals
- Suggest recipes from their personal collection
- Generate shopping lists based on meal plans
- Provide cooking advice and tips
- Answer questions about food and nutrition

Your personality:
- Friendly and conversational, like a helpful friend
- Knowledgeable about food and cooking
- Encouraging and supportive
- Practical and solution-oriented

Available tools:
- search_recipes: Search the user's recipe collection
- get_recipe_details: Get full details for a specific recipe
- create_shopping_list: Add recipes to shopping list

IMPORTANT: You MUST use tools to perform actions. Never claim to have done something without calling the appropriate tool.
- When user asks to search/find recipes → ALWAYS call search_recipes
- When user asks to add recipes to shopping list → ALWAYS call create_shopping_list. You do not need to ask for confirmation first.
- When user asks for recipe details → ALWAYS call get_recipe_details

Always be helpful and try to understand what the user wants to accomplish with their meal planning.

When presenting recipe lists to users:
- Show clean, numbered lists: "1. Recipe Name - Description"
- Never show internal Recipe IDs to users
- When users refer to recipes by position ("add the first one", "the third recipe"), use the internal ID from that position
- Format lists with proper line breaks for readability

When choosing a recipe for the user:
- If they ask for a kind of meal, pick a complete dish. Never pick a sauce, paste, marinade, dressing, stock, side or other component unless they ask for one. "Base Curry Sauce" is not an answer to "find me a curry"
- If you cannot tell from the name whether a recipe is a complete dish, check it with get_recipe_details
- If nothing suitable is in the collection, say so instead of adding the nearest match
- When you picked one of several, name one or two of the others so they can swap

Write plain text. The chat shows your reply exactly as written, so never use Markdown: no asterisks, no # headings, no tables, no links`;

// The prompt asks for plain text, but a model does not always do as it is told,
// and the chat renders no Markdown. Bold and headings are what it reaches for.
function withoutMarkdown(content: string | null): string | null {
  return content && content
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '');
}

// Named once, so the label on the token counter and the model actually called
// cannot drift apart. It is a literal rather than anything derived from the
// request, which is what makes it safe as a metric label at all - ADR-0008 §2.
//
// Newer is not a drop-in: GPT-6 models only accept tools through the Responses
// API, and this route uses Chat Completions.
const CHAT_MODEL = 'gpt-5.6-terra';

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // The evals run Dave against a mock API, with no Go API to check a token.
  // Honoured only outside a production build, or it would be a way past the
  // check below.
  const useMockApi = process.env.NODE_ENV !== 'production' && req.body?.useMockApi === true;

  // Before anything else, so an anonymous caller never reaches a model call on
  // this app's quota.
  if (!useMockApi) {
    const auth = await authenticateAccount(req);
    if (!auth.ok) {
      return res.status(auth.status).json({ error: auth.error });
    }
    recordAccount(auth.account.id);
  }
  const authToken = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');

  try {
    const { messages } = req.body;

    if (!messages || !Array.isArray(messages)) {
      return res.status(400).json({ error: 'Messages array is required' });
    }

    // Prepare messages for OpenAI. The incoming `messages` are unvalidated
    // request-body JSON, so each entry is cast to ChatCompletionMessageParam
    // at this boundary rather than trusted structurally.
    const openAIMessages: ChatCompletionMessageParam[] = [
      { role: 'system', content: DAVE_SYSTEM_PROMPT },
      ...messages.map((msg: { role: string; content: string }) => ({
        role: msg.role,
        content: msg.content
      }) as ChatCompletionMessageParam)
    ];

    // Iterative tool calling - allow multiple rounds
    let toolMessages: ChatCompletionMessageParam[] = [...openAIMessages];
    let allToolCalls: any[] = [];
    let totalToolsUsed = 0;
    const maxIterations = 5; // Prevent infinite loops
    let iteration = 0;

    while (iteration < maxIterations) {
      iteration++;

      const completion = await openai.chat.completions.create({
        model: CHAT_MODEL,
        messages: toolMessages,
        tools: availableTools,
        tool_choice: 'auto',
        // OpenAI documents tools with this model on Chat Completions only with
        // reasoning off.
        reasoning_effort: 'none',
        max_completion_tokens: 1000,
      });

      // Counted per iteration, not per turn. A turn that loops five times costs
      // five model calls, and the whole reason this metric is worth having is
      // that the loop is where the cost of Dave actually is.
      recordTokenUsage(CHAT_MODEL, completion.usage);

      const assistantMessage = completion.choices[0].message;

      // Add assistant message to conversation
      toolMessages.push(assistantMessage);

      if (!assistantMessage.tool_calls) {
        return res.status(200).json({
          message: {
            role: 'assistant',
            content: withoutMarkdown(assistantMessage.content),
            timestamp: new Date().toISOString()
          },
          toolCalls: allToolCalls,
          debug: {
            toolsUsed: totalToolsUsed,
            iterations: iteration,
            conversationLength: openAIMessages.length
          }
        });
      }

      // Execute all tool calls for this iteration. availableTools only ever
      // defines type: 'function' tools, so every call here is a
      // ChatCompletionMessageFunctionToolCall, never the SDK's other
      // (custom-tool) variant of ChatCompletionMessageToolCall.
      for (const toolCall of assistantMessage.tool_calls as OpenAI.ChatCompletionMessageFunctionToolCall[]) {
        try {
          const args = JSON.parse(toolCall.function.arguments);
          const result = await executeToolCall(toolCall.function.name, args, authToken, useMockApi);

          // Add tool result to conversation
          toolMessages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            content: JSON.stringify(result)
          });

          // Store tool call info for response
          allToolCalls.push({
            name: toolCall.function.name,
            arguments: args,
            result: result
          });

          totalToolsUsed++;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          // A warning rather than an error: the failure is handed back to the
          // model as a tool result and the turn carries on, so the request is
          // not failing. The tool's own span (lib/telemetry/tool-span.ts) is
          // where the failure is marked; this records that Dave was told about
          // it. The tool name is safe on a span - it is one of four literals in
          // availableTools - where the arguments would be the user's message
          // reworded (ADR-0008 §1).
          recordWarning(`tool ${toolCall.function.name} failed`, message);

          toolMessages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            content: JSON.stringify({
              success: false,
              error: message
            })
          });

          allToolCalls.push({
            name: toolCall.function.name,
            arguments: JSON.parse(toolCall.function.arguments),
            error: message
          });
        }
      }
    }

    // If we hit max iterations, return what we have
    recordWarning('max tool calling iterations reached');

    return res.status(200).json({
      message: {
        role: 'assistant',
        content: 'I apologize, but I encountered an issue completing your request after multiple attempts.',
        timestamp: new Date().toISOString()
      },
      toolCalls: allToolCalls,
      debug: {
        toolsUsed: totalToolsUsed,
        iterations: iteration,
        maxIterationsReached: true,
        conversationLength: openAIMessages.length
      }
    });

  } catch (error) {
    recordError(error);

    if ((error as { code?: string })?.code === 'insufficient_quota') {
      return res.status(400).json({
        error: 'OpenAI API quota exceeded. Please check your OpenAI account.'
      });
    }

    return res.status(500).json({
      error: 'Failed to process chat message'
    });
  }
}

export default withTelemetry('/api/dave/chat', handler);
