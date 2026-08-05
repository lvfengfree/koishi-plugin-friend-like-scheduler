const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const {
  buildCompletionMessage,
  createDailyAssignments,
  executeLikeTarget,
  getNextScheduleDelay,
  buildPreviewMessage,
  getOrCreatePlanState,
  scheduleDailyAssignments,
  schedulePreviewNotification,
  startImmediateRun,
} = require('../lib')

function loadPluginWithKoishiStub() {
  const originalLoad = Module._load

  const chainable = () => {
    const api = {
      default() {
        return api
      },
      description() {
        return api
      },
      role() {
        return api
      },
    }
    return api
  }

  const koishiStub = {
    Schema: {
      object(value) {
        return value
      },
      string: chainable,
      boolean: chainable,
      number: chainable,
      array() {
        return chainable()
      },
    },
    Logger: class Logger {},
  }

  delete require.cache[require.resolve('../index')]
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'koishi') return koishiStub
    return originalLoad.call(this, request, parent, isMain)
  }

  try {
    return require('../index')
  } finally {
    Module._load = originalLoad
  }
}

test('computes the next delay on the same day when the target time is still ahead', () => {
  const delay = getNextScheduleDelay('08:30', 'Asia/Hong_Kong', new Date('2026-08-05T07:00:00+08:00'))

  assert.equal(delay, 90 * 60 * 1000)
})

test('computes the next delay on the following day when the target time already passed', () => {
  const delay = getNextScheduleDelay('08:30', 'Asia/Hong_Kong', new Date('2026-08-05T09:00:00+08:00'))

  assert.equal(delay, (23 * 60 + 30) * 60 * 1000)
})

test('executes sendLike on the selected bot and clamps likes to the daily limit', async () => {
  const calls = []
  const bots = [
    {
      selfId: 'onebot-main',
      internal: {
        async sendLike(userId, times) {
          calls.push({ userId, times })
        },
      },
    },
  ]

  await executeLikeTarget(bots, {
    userId: '123456',
    likes: 99,
    botSelfId: 'onebot-main',
  })

  assert.deepEqual(calls, [{
    userId: '123456',
    times: 10,
  }])
})

test('creates one unique random time per enabled target inside the configured daily window', () => {
  const randomValues = [0, 0, 0.999]
  const assignments = createDailyAssignments({
    timezone: 'Asia/Hong_Kong',
    windowStart: '08:00',
    windowEnd: '08:02',
    targets: [
      { name: 'A', userId: '111', likes: 3, enabled: true },
      { name: 'B', userId: '222', likes: 4, enabled: true },
      { name: 'C', userId: '333', likes: 5, enabled: false },
    ],
  }, {
    now: new Date('2026-08-05T07:00:00+08:00'),
    random: () => randomValues.shift() ?? 0,
  })

  assert.equal(assignments.length, 2)
  assert.deepEqual(assignments.map((item) => item.name), ['A', 'B'])
  assert.deepEqual(assignments.map((item) => item.time), ['08:00', '08:02'])
  assert.equal(new Set(assignments.map((item) => item.time)).size, 2)
  assert.ok(assignments.every((item) => item.dateKey === '2026-08-05'))
})

test('moves the plan to tomorrow when today is already outside the random window', () => {
  const assignments = createDailyAssignments({
    timezone: 'Asia/Hong_Kong',
    windowStart: '08:00',
    windowEnd: '22:00',
    targets: [
      { name: 'A', userId: '111', likes: 3, enabled: true },
    ],
  }, {
    now: new Date('2026-08-05T22:30:00+08:00'),
    random: () => 0,
  })

  assert.equal(assignments.length, 1)
  assert.equal(assignments[0].dateKey, '2026-08-06')
  assert.equal(assignments[0].time, '08:00')
})

test('generates different times for the same users on the next day when other slots are available', () => {
  const runtimeState = {
    plans: new Map(),
  }

  const config = {
    timezone: 'Asia/Hong_Kong',
    windowStart: '08:00',
    windowEnd: '08:10',
    targets: [
      { name: 'A', userId: '111', likes: 10, enabled: true },
      { name: 'B', userId: '222', likes: 10, enabled: true },
    ],
  }

  const dayOne = getOrCreatePlanState(runtimeState, config, {
    now: new Date('2026-08-05T23:00:00+08:00'),
    random: () => 0,
  })

  const dayTwo = getOrCreatePlanState(runtimeState, config, {
    now: new Date('2026-08-06T23:00:00+08:00'),
    random: () => 0,
  })

  const dayOneTimes = new Map(dayOne.assignments.map((assignment) => [assignment.userId, assignment.time]))

  assert.equal(dayOne.dateKey, '2026-08-06')
  assert.equal(dayTwo.dateKey, '2026-08-07')
  for (const assignment of dayTwo.assignments) {
    assert.notEqual(assignment.time, dayOneTimes.get(assignment.userId))
  }
})

test('sends a completion message after all daily tasks finish and includes user names with times', async () => {
  const likeCalls = []
  const privateMessages = []
  const timers = []
  const ctx = {
    bots: [
      {
        selfId: 'onebot-main',
        internal: {
          async sendLike(userId, times) {
            likeCalls.push({ userId, times })
          },
        },
        async sendPrivateMessage(userId, content) {
          privateMessages.push({ userId, content })
        },
      },
    ],
    setTimeout(callback, delay) {
      timers.push({ callback, delay })
      return () => {}
    },
  }

  const assignments = [
    {
      dateKey: '2026-08-05',
      name: '琪亚娜',
      userId: '1077689178',
      time: '08:00',
      likes: 10,
      scheduledAt: new Date('2026-08-05T08:00:00+08:00'),
    },
    {
      dateKey: '2026-08-05',
      name: '布洛妮娅',
      userId: '1877867677',
      time: '08:01',
      likes: 10,
      scheduledAt: new Date('2026-08-05T08:01:00+08:00'),
    },
  ]

  const state = scheduleDailyAssignments(ctx, assignments, {
    notifyUserId: '1077689178',
    botSelfId: 'onebot-main',
  })

  assert.equal(timers.length, 2)
  assert.equal(state.totalCount, 2)
  assert.equal(state.completedCount, 0)

  await timers[0].callback()
  assert.equal(state.completedCount, 1)
  assert.equal(privateMessages.length, 0)

  await timers[1].callback()
  assert.equal(state.completedCount, 2)
  assert.equal(privateMessages.length, 1)
  assert.equal(privateMessages[0].userId, '1077689178')
  assert.ok(privateMessages[0].content.includes('琪亚娜已完成您的每日任务！'))
  assert.ok(privateMessages[0].content.includes('琪亚娜 08:00'))
  assert.ok(privateMessages[0].content.includes('布洛妮娅 08:01'))
  assert.ok(privateMessages[0].content.includes('2/2'))
  assert.equal(privateMessages[0].content.includes('点赞'), false)
  assert.deepEqual(likeCalls, [
    { userId: '1077689178', times: 10 },
    { userId: '1877867677', times: 10 },
  ])
})

test('builds a completion message without mentioning forbidden wording', () => {
  const text = buildCompletionMessage({
    completedCount: 5,
    totalCount: 5,
    assignments: [
      { name: 'A', userId: '111', time: '08:00' },
      { name: 'B', userId: '222', time: '09:00' },
    ],
  })

  assert.ok(text.includes('琪亚娜已完成您的每日任务！'))
  assert.ok(text.includes('今日进度：5/5'))
  assert.ok(text.includes('A 08:00'))
  assert.equal(text.includes('点赞'), false)
})

test('builds a preview message for tomorrow without forbidden wording', () => {
  const text = buildPreviewMessage({
    dateKey: '2026-08-06',
    totalCount: 2,
    assignments: [
      { name: 'A', userId: '111', time: '15:30' },
      { name: 'B', userId: '222', time: '18:50' },
    ],
  })

  assert.ok(text.includes('舰长 这是明天的任务 快看看'))
  assert.ok(text.includes('明日总数：2'))
  assert.ok(text.includes('A 15:30'))
  assert.equal(text.includes('点赞'), false)
})

test('schedules a 23:00 preview notification for tomorrow plan', async () => {
  const privateMessages = []
  const timers = []
  const ctx = {
    bots: [
      {
        selfId: 'onebot-main',
        internal: {
          async sendLike() {},
        },
        async sendPrivateMessage(userId, content) {
          privateMessages.push({ userId, content })
        },
      },
    ],
    setTimeout(callback, delay) {
      timers.push({ callback, delay })
      return () => {}
    },
  }

  const state = {
    plans: new Map(),
  }

  schedulePreviewNotification(ctx, state, {
    timezone: 'Asia/Hong_Kong',
    windowStart: '08:00',
    windowEnd: '22:00',
    botSelfId: 'onebot-main',
    notifyUserId: '1077689178',
    notifyBotSelfId: 'onebot-main',
    targets: [
      { name: 'A', userId: '111', enabled: true, likes: 10 },
      { name: 'B', userId: '222', enabled: true, likes: 10 },
    ],
  }, {
    now: () => new Date('2026-08-05T22:00:00+08:00'),
    random: () => 0,
  })

  assert.equal(timers.length, 1)
  assert.equal(timers[0].delay, 60 * 60 * 1000)

  await timers[0].callback()

  assert.equal(privateMessages.length, 1)
  assert.equal(privateMessages[0].userId, '1077689178')
  assert.ok(privateMessages[0].content.includes('舰长 这是明天的任务 快看看'))
  assert.ok(privateMessages[0].content.includes('A 08:00'))
  assert.ok(privateMessages[0].content.includes('B 08:01'))
})

test('starts an immediate run sequentially and waits a random delay between tasks', async () => {
  const likeCalls = []
  const waited = []
  const ctx = {
    bots: [
      {
        selfId: 'onebot-main',
        internal: {
          async sendLike(userId, times) {
            likeCalls.push({ userId, times })
          },
        },
      },
    ],
  }

  const state = {
    dateKey: '2026-08-05',
    assignments: [
      { key: '1', name: 'A', userId: '111', likes: 10, time: '15:30' },
      { key: '2', name: 'B', userId: '222', likes: 10, time: '18:50' },
    ],
    totalCount: 2,
    completedCount: 0,
    completedKeys: new Set(),
    completionSent: false,
  }

  await startImmediateRun(ctx, state, {
    botSelfId: 'onebot-main',
  }, {
    random: () => 0,
    wait: async (ms) => {
      waited.push(ms)
    },
  })

  assert.deepEqual(likeCalls, [
    { userId: '111', times: 10 },
    { userId: '222', times: 10 },
  ])
  assert.deepEqual(waited, [30 * 1000])
  assert.equal(state.completedCount, 2)
})

test('plugin registers immediate command and button interaction entry', () => {
  const { apply } = loadPluginWithKoishiStub()
  const commands = []
  const events = []

  const ctx = {
    logger() {
      return {
        info() {},
        warn() {},
      }
    },
    on(name, callback) {
      events.push({ name, callback })
    },
    command(definition) {
      const entry = {
        definition,
        actionHandler: null,
        action(handler) {
          entry.actionHandler = handler
          return entry
        },
      }
      commands.push(entry)
      return entry
    },
  }

  apply(ctx, {
    targets: [],
    notifyUserId: '1077689178',
  })

  assert.equal(commands.some((entry) => entry.definition.includes('立即点赞')), true)
  assert.equal(events.some((entry) => entry.name === 'interaction/button'), true)
})
