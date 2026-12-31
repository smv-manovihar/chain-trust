import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAppRoute, linkAppPages, splitReply } from '../lib/chat-links';

const LINK = '[Open Notifications](/customer/notifications)';
const CODE = '[action:navigate|href:/customer/notifications|label:Open Notifications]';
const BUTTON = { label: 'Open Notifications', href: '/customer/notifications' };

test('every way of offering a page becomes a link', () => {
  assert.equal(linkAppPages(`See ${LINK}`), `See ${LINK}`);
  assert.equal(linkAppPages('[Open Notifications](href:/customer/notifications)'), LINK);
  assert.equal(linkAppPages(`See ${CODE}`), `See ${LINK}`);
  assert.equal(linkAppPages(`See \`${CODE}\``), `See ${LINK}`);
  assert.equal(linkAppPages(`| ${CODE.replaceAll('|', '\\|')} |`), `| ${LINK} |`);
  assert.equal(linkAppPages('[action: navigate | href: "/customer" | label: Home]'), '[Home](/customer)');
  assert.equal(linkAppPages('[action:navigate|href:/customer/settings?tab=security]'), '[Settings](/customer/settings?tab=security)');
});

test('other text stays as it is', () => {
  for (const text of ['Take **2 pills** daily', '`/etc/passwd`', '[Docs](https://example.com/customer)', `\`\`\`\n${CODE}\n\`\`\``]) {
    assert.equal(linkAppPages(text), text);
    assert.deepEqual(splitReply(text), { body: text, links: [], followUps: [] });
  }
});

test('only pages that exist are app pages', () => {
  for (const href of ['/customer', '/verify', '/customer/settings?tab=security', '/customer/cabinet/69fc9ff0', '/manufacturer/batches/B-123']) {
    assert.equal(isAppRoute(href), true, href);
  }
  for (const href of ['https://example.com', 'javascript:alert(1)', '//example.com', '/customers', '/customer/refills', '/manufacturer/batches/<ID>', '/api/media/x.jpg', '', undefined]) {
    assert.equal(isAppRoute(href), false, String(href));
  }
  assert.equal(linkAppPages('See [Refills](/customer/refills).'), 'See Refills.');
  assert.equal(linkAppPages('[action:navigate|href:https://example.com|label:Go]'), 'Go');
});

test('the full address of this site is an app page, another site is not', () => {
  const site = 'http://localhost:3000';
  assert.equal(linkAppPages(`[Home](${site}/customer)`, false, site), '[Home](/customer)');
  assert.equal(linkAppPages('[Home](https://example.com/customer)', false, site), '[Home](https://example.com/customer)');
});

test('a mentioned page is a text link, never a button', () => {
  for (const [text, body] of [
    ['go to the **/customer/notifications** page', 'go to the [Notifications](/customer/notifications) page'],
    ['You are on Prescriptions (route `/customer/prescriptions`)', 'You are on Prescriptions (route [Prescriptions](/customer/prescriptions))'],
    ['It is on `/verify`', 'It is on [Verify Product](/verify)'],
    ['The [Notifications](/customer/notifications) page lists alerts.', 'The [Notifications](/customer/notifications) page lists alerts.'],
  ]) {
    assert.deepEqual(splitReply(text), { body, links: [], followUps: [] });
  }
});

test('a link offered after the text becomes a button', () => {
  assert.deepEqual(splitReply(`You have 2 alerts.\n\n${LINK}`), { body: 'You have 2 alerts.', links: [BUTTON], followUps: [] });
  assert.deepEqual(splitReply(`See them here: ${LINK}`), { body: 'See them here.', links: [BUTTON], followUps: [] });
  assert.deepEqual(splitReply(`Old reply ${CODE} with more text.`).links, [BUTTON]);
  assert.equal(splitReply('Go to [Settings](/customer/settings)').body, 'Go to [Settings](/customer/settings)');
});

test('a next step stays in the text and its page becomes a button', () => {
  for (const heading of ['**Next step:**', '**Next step**:', '### Next steps\n', 'Next step:', '👉 **Next step:**']) {
    assert.deepEqual(splitReply(`You missed a dose.\n\n${heading} Read the alert. ${LINK}`), {
      body: `You missed a dose.\n\n${heading} Read the alert.`, links: [BUTTON], followUps: [],
    }, heading);
  }
  const inline = 'Hi.\n\n**Next step:** Open [Settings](/customer/settings) and turn it off.';
  assert.deepEqual(splitReply(inline), { body: inline, links: [{ label: 'Settings', href: '/customer/settings' }], followUps: [] });
  assert.deepEqual(splitReply(`Hi.\n\n**Next step:** ${LINK} ${LINK}`), { body: 'Hi.', links: [BUTTON], followUps: [] });
});

test('nothing half-received is shown while the reply arrives', () => {
  for (const cut of [3, 8, 20, CODE.length - 1]) assert.equal(linkAppPages(`See ${CODE.slice(0, cut)}`, true), 'See ');
  assert.equal(linkAppPages('Values [a', false), 'Values [a');
  assert.deepEqual(splitReply(`Hi.\n\n**Next step:** Read it. ${LINK}`, true), { body: `Hi.\n\n**Next step:** Read it. ${LINK}`, links: [], followUps: [] });
});

const FOLLOW_UPS = ['Which doses did I miss?', 'When does it expire?'];
const LIST = '- Which doses did I miss?\n- "When does it **expire**?"';

test('follow-up questions are taken out of the reply', () => {
  for (const heading of ['**Follow-up questions:**', '### Follow-up questions', '**Follow up questions**:', 'Follow-ups:']) {
    assert.deepEqual(splitReply(`You missed one.\n\n**Next step:** Read the alert. ${LINK}\n\n${heading}\n${LIST}`), {
      body: 'You missed one.\n\n**Next step:** Read the alert.', links: [BUTTON], followUps: FOLLOW_UPS,
    }, heading);
  }
});

test('follow-up questions work in any order and with a link added after them', () => {
  const section = `**Follow-up questions:**\n${LIST}`;
  for (const text of [`Hi.\n\n${section}\n\n**Next step:** Read it. ${LINK}`, `Hi.\n\n**Next step:** Read it.\n\n${section}\n\n${LINK}`]) {
    assert.deepEqual(splitReply(text), { body: 'Hi.\n\n**Next step:** Read it.', links: [BUTTON], followUps: FOLLOW_UPS });
  }
  assert.deepEqual(splitReply('Hi.\n\n**Follow-up questions:** One? Two?').followUps, ['One?', 'Two?']);
});

test('at most three short follow-up questions are offered, and none while streaming', () => {
  const many = ['a?', 'b?', 'b?', 'x'.repeat(200), 'c?', 'd?'].map((q) => `- ${q}`).join('\n');
  assert.deepEqual(splitReply(`Hi.\n**Follow-up questions:**\n${many}`).followUps, ['a?', 'b?', 'c?']);
  assert.deepEqual(splitReply(`Hi.\n\n**Follow-up questions:**\n${LIST}`, true), { body: 'Hi.', links: [], followUps: [] });
  for (const text of ['Follow up with your doctor.', '- Follow-up visit is on Monday', 'Follow-up: see your doctor in 2 weeks.']) {
    assert.deepEqual(splitReply(text), { body: text, links: [], followUps: [] });
  }
});
