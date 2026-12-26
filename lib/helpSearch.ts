import { HELP_ARTICLES } from "./helpArticles";

const normalise = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;

// Also matches simple endings: payment/payments, cancel/cancelled, clean/cleaning.
const contains = (text: string, keyword: string) =>
  new RegExp(` ${keyword}(s|es|d|ed|led|ing)? `).test(text);

/** Articles that match the question, best first. No third-party service is used. */
export function searchHelp(question: string) {
  const text = normalise(question);
  return HELP_ARTICLES.map((article) => ({
    article,
    // A phrase of n words scores n * n, so "delete account" beats "account".
    score: article.keywords.reduce((sum, k) => (contains(text, k) ? sum + k.split(" ").length ** 2 : sum), 0),
  }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ article: { id, title, body } }) => ({ id, title, body }));
}

export const isGreeting = (s: string) => /^ (hi|hello|hey|good (morning|afternoon|evening)) (there )?$/.test(normalise(s));
