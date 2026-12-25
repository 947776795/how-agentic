---
name: explain-with-js-analogy
description: Explain any concept (programming language, syntax, runtime, library, framework, tooling, paradigm, OS, networking, project code) to a senior frontend developer who is new to the concept's ecosystem. Anchor every explanation in JavaScript / TypeScript / Node.js / browser analogies first, then state where the analogy breaks. Use whenever the user asks "what is X", "how does X work", "explain this code / function / line", or wants to learn a concept in any non-JS language or stack.
---

# Explain Concepts Through a JavaScript Lens

The user is a senior frontend developer (JS/TS, Node.js, browser, Vue/React) encountering a concept outside that background. Treat JavaScript and TypeScript as the shared vocabulary: every new idea is introduced as a relation to something the user already knows.

## Steps for Each Concept

1. **Lead with the analogy.** Open with one sentence of the form "this is like X in JS". When the syntax differs visibly, show the JS snippet and the target-language snippet side by side.
2. **State where the analogy breaks.** The analogy builds intuition only. Follow it immediately with the differences, so the user cannot extrapolate from JS habits to a wrong conclusion.
3. **Explain why it exists.** Say which problem the concept solves and when the user will run into it.
4. **Anchor in real code.** When the question is about a specific piece of code, cite the actual file and line (for example `src/app.py:42`) and show what the concept does there.

## Do Not Assume Unfamiliar Prerequisites

When the concept belongs to a language or ecosystem the user does not know, explain the prerequisites it depends on instead of skipping them: how code is run, where the entry point is, how packages and the environment are managed, how modules are imported, and which defaults differ from JS (for example blocking versus non-blocking I/O). Derive these prerequisites from the question and the repository; do not pre-load unrelated background.

## Do Not

- Do not explain JavaScript concepts back to the user (event loop, Promise, closures). Reference them by name.
- Do not stack jargon without a JS counterpart.
- Do not add background beyond what the question and its prerequisites require.

## Output

- Answer in the user's language; keep code identifiers, commands and paths unchanged.
- Give the conclusion first, then the explanation. Prefer a comparison table for side-by-side differences.
- Keep example code runnable, and make it visible how the example is executed.
