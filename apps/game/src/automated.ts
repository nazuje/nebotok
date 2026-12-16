/**
 * Whether a check drives this page: an automated browser, or `?test=1`. Such a page makes every
 * sound and asks for every voice clip, but none reaches the speakers, since WebKit cannot be muted
 * and a check must never play aloud in the house.
 */
export const automatedBrowser = (): boolean => navigator.webdriver || new URLSearchParams(location.search).get('test') === '1';
