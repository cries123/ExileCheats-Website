/* What the review channel shows: the panel and one card per review.
   Plain objects that discord.js sends as they are, so they can be tested. */
export const BRAND_RED = 0xd92d20;
export const IDS = {
  start: 'review:start',
  stars: (n) => `review:stars:${n}`,
  modal: (n) => `review:modal:${n}`
};
export const STAR_ID = /^review:stars:([1-5])$/;
export const MODAL_ID = /^review:modal:([1-5])$/;
export const ORDER_FIELD = 'order';
export const TEXT_FIELD = 'text';

const BUTTON = 2;
const ROW = 1;
const PRIMARY = 1;
const SECONDARY = 2;
const SHORT = 1;
const PARAGRAPH = 2;

export const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
const number = (n) => n.toLocaleString('en-US');

/* "5 ★ ██████████  4,961  94.5%": the bar is out of 10 blocks. */
export function starLines(perStar, count) {
  const width = String(number(Math.max(0, ...perStar))).length;
  return [5, 4, 3, 2, 1].map(s => {
    const n = perStar[s - 1] || 0;
    const share = count ? n / count : 0;
    const blocks = Math.round(share * 10);
    const pct = count ? `${(share * 100).toFixed(1)}%` : '0%';
    return `${s} ★ ${'█'.repeat(blocks)}${'░'.repeat(10 - blocks)}  ${number(n).padStart(width)}  ${pct.padStart(6)}`;
  });
}

export function panelMessage(stats, percent) {
  const count = stats ? stats.count : 0;
  const head = count
    ? `**${stats.average.toFixed(2)} / 5** from ${number(count)} ${count === 1 ? 'review' : 'reviews'}`
    : 'No reviews yet. Be the first.';
  return {
    embeds: [{
      color: BRAND_RED,
      title: 'Customer reviews',
      description: [
        head,
        count ? '```\n' + starLines(stats.perStar, count).join('\n') + '\n```' : '',
        `Bought from us? Tell others what you think. Everyone who leaves a review, good or bad, gets **${percent}% off** their next order.`
      ].filter(Boolean).join('\n'),
      footer: { text: 'You need your order number: it is in your purchase email and on your dashboard.' }
    }],
    components: [{ type: ROW, components: [{ type: BUTTON, style: PRIMARY, custom_id: IDS.start, label: 'Send review', emoji: { name: '📝' } }] }],
    allowedMentions: { parse: [] }
  };
}

export function reviewCard(review, memberId, when = new Date()) {
  return {
    embeds: [{
      color: BRAND_RED,
      description: [
        `<@${memberId}>`,
        `**${stars(review.stars)}**`,
        `**${review.productName}** · Verified purchase`,
        '> ' + String(review.text).replace(/\n+/g, '\n> ')
      ].join('\n'),
      timestamp: when.toISOString()
    }],
    allowedMentions: { parse: [] }
  };
}

export function starPicker() {
  return {
    content: 'How many stars would you give it?',
    components: [{
      type: ROW,
      components: [1, 2, 3, 4, 5].map(n => ({ type: BUTTON, style: SECONDARY, custom_id: IDS.stars(n), label: `${n} ★` }))
    }],
    flags: 64,
  };
}

export function reviewModal(n) {
  return {
    custom_id: IDS.modal(n),
    title: `Your review (${stars(n)})`,
    components: [
      { type: ROW, components: [{ type: 4, custom_id: ORDER_FIELD, style: SHORT, label: 'Order number', placeholder: 'EX-XXXXXXXX (in your purchase email)', min_length: 11, max_length: 20, required: true }] },
      { type: ROW, components: [{ type: 4, custom_id: TEXT_FIELD, style: PARAGRAPH, label: 'Your review', placeholder: 'What did you like or not like?', min_length: 10, max_length: 500, required: true }] }
    ]
  };
}

/* The private message after a review is posted. */
export const thanks = (code, percent) =>
  `Thanks for your review! Here is your **${percent}% off** code for your next order: \`${code}\`\nEnter it at checkout on exilecheats.net. It works once.`;

export const REFUSED = {
  'not-found': "We couldn't find a paid order with that number. Check it in your purchase email or on your dashboard (it looks like EX-XXXXXXXX).",
  'already-reviewed': 'That order has already been reviewed. Each order can be reviewed once.'
};
