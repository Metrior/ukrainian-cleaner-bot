require('dotenv').config();
const { Telegraf, Markup } = require('telegraf');

const bot = new Telegraf(process.env.BOT_TOKEN);

// key: `${chatId}:${userId}` -> { messageId, timeoutId, resolved }
const pending = new Map();

/**
 * When new users join the group
 */
bot.on('new_chat_members', async (ctx) => {
  const chatId = ctx.chat.id;
  const members = ctx.message.new_chat_members || [];

  for (const member of members) {
    // Ignore bots
    if (member.is_bot) continue;

    const userId = member.id;
    const fullName = [member.first_name, member.last_name].filter(Boolean).join(' ') || member.username || 'Користувач';

    // Mention user in HTML format
    const mention = `<a href="tg://user?id=${userId}">${fullName}</a>`;
    const text = `${mention} Слава Україні!`;

    // Inline keyboard
    const keyboard = Markup.inlineKeyboard([
      [
        Markup.button.callback('Героям Слава!', `ok:${chatId}:${userId}`),
        Markup.button.callback('...понад усе!', `ban:${chatId}:${userId}`)
      ]
    ]);

    const sent = await ctx.reply(text, {
      parse_mode: 'HTML',
      ...keyboard
    });

    const key = `${chatId}:${userId}`;

    // Just in case something old exists
    const old = pending.get(key);
    if (old) clearTimeout(old.timeoutId);

    // 60-second timeout
    const timeoutId = setTimeout(async () => {
      const state = pending.get(key);
      if (!state || state.resolved) return;

      try {
        await ctx.telegram.banChatMember(chatId, userId);
      } catch (err) {
        console.error('Failed to ban user (timeout):', err);
      }

      try {
        await ctx.telegram.deleteMessage(chatId, state.messageId);
      } catch (err) {
        console.error('Failed to delete message (timeout):', err);
      }

      pending.delete(key);
    }, 60_000);

    pending.set(key, {
      messageId: sent.message_id,
      timeoutId,
      resolved: false
    });
  }
});

/**
 * Handle button clicks
 */
bot.on('callback_query', async (ctx) => {
  const data = ctx.callbackQuery.data || '';
  const [action, chatIdStr, userIdStr] = data.split(':');

  if (!action || !chatIdStr || !userIdStr) {
    return ctx.answerCbQuery();
  }

  const chatId = Number(chatIdStr);
  const userId = Number(userIdStr);
  const fromId = ctx.from.id;
  const key = `${chatId}:${userId}`;
  const state = pending.get(key);

  // Nothing pending – message already processed/expired
  if (!state) {
    return ctx.answerCbQuery('Цей запит вже неактивний.');
  }

  // Only the tagged user can press the buttons
  if (fromId !== userId) {
    return ctx.answerCbQuery('Ця кнопка не для тебе 🙂', { show_alert: true });
  }

  // Mark as resolved so timeout doesn’t trigger after this
  state.resolved = true;
  clearTimeout(state.timeoutId);
  pending.delete(key);

  if (action === 'ok') {
    // Correct answer: just delete message
    try {
      await ctx.telegram.deleteMessage(chatId, state.messageId);
    } catch (err) {
      console.error('Failed to delete message (ok):', err);
    }

    return ctx.answerCbQuery('Ласкаво просимо!');
  }

  if (action === 'ban') {
    // Wrong answer: ban + delete
    try {
      await ctx.telegram.banChatMember(chatId, userId);
    } catch (err) {
      console.error('Failed to ban user (button):', err);
    }

    try {
      await ctx.telegram.deleteMessage(chatId, state.messageId);
    } catch (err) {
      console.error('Failed to delete message (ban):', err);
    }

    return ctx.answerCbQuery('До побачення 👋');
  }

  // Fallback
  return ctx.answerCbQuery();
});

bot.launch().then(() => {
  console.log('Bot started');
});

// Graceful stop (important for hosting)
process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
