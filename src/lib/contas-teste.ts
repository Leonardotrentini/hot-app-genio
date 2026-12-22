/** IDs do Telegram usados em teste: INSIGHTS_TEST_IDS, separados por vírgula ou espaço. Ficam fora dos Insights e do rastreamento. */
export const idsDeTeste = () => (process.env.INSIGHTS_TEST_IDS || "").split(/[\s,;]+/).filter((x) => /^\d+$/.test(x));
