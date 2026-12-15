export function createLocalMatcher(SOUNDS, history, matchCounts) {
  const soundsByMention = new Map();
  for (const sound of SOUNDS) {
    for (const keyword of sound.mentionKeywords || []) soundsByMention.set(keyword, sound);
  }
  const calmNames = new Set(['Boop', 'Ding', 'Wii Theme', 'Heavenly Music']);
  const calm = SOUNDS.filter(sound => calmNames.has(sound.name));
  // These reactions carry a specific meaning, even when also tagged "surprise" or "setback".
  const specific = [
    { beat: 'refusal', names: ['How About No', 'Nope', 'Hell Naw', 'Denied', 'Nooooo'],
      cue: /^(?:no|nah|nope)[.!?。！]*$|\b(?:hard pass|absolutely not|i refuse|i said no|not a chance|hell (?:no|nah)|no thanks|no thank you|i don't want to|request (?:was )?denied)\b|我拒绝|我拒絕|免谈|免談|绝对不行|絕對不行|才不要|不用了[，, ]*谢谢|不用了[，, ]*謝謝|谢绝|謝絕/i },
    { beat: 'disbelief', names: ['Stop the Cap', 'Lie Detector'],
      cue: /\b(?:you(?:'re| are) lying|caught (?:.+ )?lying|that's a lie|that is a lie|made (?:it|that) up|calling your bluff|stop the cap)\b|你骗人|你騙人|[撒說说]谎|[撒說说]謊|瞎编|瞎編|吹牛/i },
    { beat: 'judgment', names: ['Bombastic Side Eye'],
      cue: /\b(?:side eye|the audacity|how dare|judging you)\b|翻白眼|侧目|側目/i },
  ];
  const specificNames = new Set(specific.flatMap(group => group.names));
  const groupForText = text => specific.find(group => group.cue.test(text));

  // Each cue describes part of a setup. A missing piece may come from the
  // immediately preceding phrase when the speaker pauses mid-story.
  const comebacks = [
    {
      clips: ['Glass Shatter'],
      nearMiss: /\b(?:almost|nearly|narrowly|close call)\b|差[点點]|险些|險些/,
      nearMissClips: ['Oh Great Heavens', 'Crowd Gasp'],
      reason: 'That sounds like a frightening close call or collision.',
      cues: [/\b(?:hit|struck|clipped|run over|knocked (?:down|over)) by (?:(?:a|an|the|that|this|another|speeding|moving) ){0,3}(?:car|truck|bus|van|suv|vehicle)\b|\b(?:car|truck|bus|van|suv|driver) (?:almost |nearly )?(?:(?:hit|struck|clipped) (?:me|us|him|her|them)|ran (?:me|us|him|her|them) over)\b|(?:被|差点被|差點被)(?:一[辆輛]|这[辆輛]|這[辆輛])?(?:汽[车車]|卡[车車]|[车車])(?:给|給)?(?:撞|[辗輾]过)/],
      resolved: /\b(?:never|didnt|did not) (?:(?:get|got) (?:hit|struck|clipped|run over)|hit|run over)\b|(?:没有|沒有|没|沒)被/,
    },
    {
      clips: ['Ur Done'],
      cues: [
        /\b(?:didnt|did not|havent|have not|never|forgot to|barely) (?:even |really )?(?:study|studied|prepare|prepared|revise|revised)\b|\b(?:didnt|did not|havent|have not|forgot to|still (?:havent|have not)) (?:even )?(?:do|done|finish|finished|start|started|turn in) (?:any |my |the |that )?(?:homework|assignment|project|paper)\b|\b(?:forgot|skipped) (?:my |the )?(?:homework|assignment)\b|(?:没|沒|还没|還沒)(?:做|写|寫|交|完成)(?:完)?(?:作业|作業)|(?:没|沒)(?:复习|複習|准备|準備)/,
        /\b(?:exam|test|quiz|final|finals|due|deadline)\b(?: \w+){0,4} (?:tomorrow|today|tonight|in (?:an?|one|two|three|\d+) (?:hours?|minutes?))\b|\b(?:tomorrow|today|tonight)\b(?: \w+){0,5} (?:exam|test|quiz|final|finals|deadline)\b|(?:明天|今天|今晚|马上|馬上).{0,6}(?:考试|考試|要交)|(?:考试|考試).{0,5}(?:明天|今天)/,
      ],
      resolved: /\b(?:exam|test|quiz) (?:was |is |got )(?:cancelled|canceled|postponed)\b|\b(?:but|now) (?:im ready|i finished|i did finish|ive finished)\b|考试取消|考試取消/,
    },
    { clips: ['Let Him Cook'], cues: [/\b(?:hear me out|let me finish my (?:idea|pitch)|i have a (?:wild|crazy) idea)\b|听我说完|聽我說完|我有个大胆的想法/] },
    { clips: ['Are You Serious Right Now', 'Oh Great Heavens'], cues: [/\b(?:sent|posted|texted)\b(?: \w+){0,6} (?:wrong (?:group chat|chat|person)|whole company)\b|发错群|發錯群|发错人|發錯人/] },
    { clips: ["Ain't Nobody Got Time for That", 'Two Hours Later'], cues: [/\b(?:on hold|in (?:the )?(?:line|queue)|waiting) (?:for )?(?:an? hour|hours|two hours|three hours|forever)\b|排[队隊].{0,5}(?:一|两|兩)个?小[时時]/] },
  ];
  const soundByName = new Map(SOUNDS.map(sound => [sound.name, sound]));
  const comebackNames = new Set(comebacks.flatMap(reply => reply.clips.concat(reply.nearMissClips || [])));

  function spokenReply(text, previous) {
    const current = normalizeTitle(text);
    for (const reply of comebacks) {
      if (reply.resolved?.test(current) || !reply.cues.some(cue => cue.test(current))) continue;
      const last = normalizeTitle(previous || '');
      if (!reply.cues.every(cue => cue.test(current) || (cue.test(last) && !reply.resolved?.test(last)))) continue;
      const clips = reply.nearMiss?.test(current) ? reply.nearMissClips : reply.clips;
      const options = clips.map(name => soundByName.get(name)).filter(Boolean);
      if (!options.length) continue;
      const primary = options[0];
      const matched = history.some(item => item.sound.slug === primary.slug) ? pickFresh(options) : primary;
      return { matched, reason: reply.reason || matched.trigger };
    }
    return null;
  }

  // Index sounds by slug for readable rule lookups
  const idxOf = (slug) => SOUNDS.findIndex(s => s.slug === slug);
  const normalizeTitle = text => text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9\p{Script=Han}]+/gu, ' ').trim();
  const isChinese = text => /\p{Script=Han}/u.test(text);
  const chineseReactions = {
    awkward: '这下气氛有点尴尬了。',
    setback: '这次有点倒霉，配个苦情音效吧。',
    bravado: '这份自信值得一个霸气的出场音效。',
    waiting: '等了这么久，来点背景音吧。',
    win: '这一刻值得庆祝！',
    surprise: '这个反转来得太突然了！',
    chaos: '场面已经失控了，音效也跟着放飞一下。',
    suspense: '结果揭晓之前，先把悬念拉满。',
    mundane: '平凡的一刻也值得隆重登场。',
    laugh: '听到你笑了，配上一阵笑声。'
  };
  const laughSounds = SOUNDS.filter(sound => sound.beats?.includes('laugh') || ['Goofy Ahh Laugh', 'Sitcom Laugh Track', 'Scooby Laugh', 'LOL'].includes(sound.name));

  function pickFresh(sounds) {
    const age = sound => {
      const i = history.findIndex(item => item.sound.slug === sound.slug);
      return i < 0 ? Infinity : i;
    };
    const oldest = Math.max(...sounds.map(age));
    const choices = sounds.filter(sound => age(sound) === oldest);
    const count = sound => matchCounts.get(sound.slug) || 0;
    const lowest = Math.min(...choices.map(count));
    const underplayed = choices.filter(sound => count(sound) === lowest);
    return underplayed[Math.floor(Math.random() * underplayed.length)];
  }

  // A standalone laugh is a reaction. Keep the setup in a sentence like "nobody laughed."
  function isLaughing(text) {
    return /^(?:(?:ha+\s*){2,}|(?:he+\s*){2,}|lol+|lmao+|lmfao+|rofl|lulz|(?:im )?(?:dying laughing|cracking up))$/.test(normalizeTitle(text));
  }

  // Score a single sound against the user's text.
  //   sound-name mention   = 12 pts (e.g. user literally says "rizz")
  //   phrase match         =  5 pts each
  //   keyword (whole word) =  1 pt each
  function scoreSound(text, sound) {
    const padded = ' ' + text.toLowerCase().replace(/[^\w\s'-]/g, ' ').replace(/\s+/g, ' ') + ' ';
    let score = 0;

    const nameLower = ' ' + sound.name.toLowerCase() + ' ';
    if (padded.includes(nameLower)) score += 12;

    for (const phrase of (sound.phrases || [])) {
      if (padded.includes(' ' + phrase + ' ')) {
        score += 5;
      }
    }

    const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const kw of (sound.keywords || [])) {
      // Trailing "*" means stem match — e.g. "crash*" hits crash, crashed, crashing.
      if (kw.endsWith('*')) {
        const stem = kw.slice(0, -1);
        if (new RegExp('\\b' + escape(stem) + '\\w*', 'i').test(text)) score += 1;
      } else {
        if (new RegExp('\\b' + escape(kw) + '\\b', 'i').test(text)) score += 1;
      }
    }

    return score;
  }

  // A recent match needs a stronger cue to beat another relevant clip.
  function bestKeywordMatch(text) {
    let bestScore = -Infinity;
    let choices = [];
    for (const sound of SOUNDS) {
      if (sound.requestOnly || comebackNames.has(sound.name)) continue;
      const score = scoreSound(text, sound);
      if (!score || specificNames.has(sound.name)) continue;
      const recent = history.some(item => item.sound.slug === sound.slug);
      const adjusted = recent ? score - 4 : score;
      if (adjusted > bestScore) {
        bestScore = adjusted;
        choices = [];
      }
      if (adjusted === bestScore) choices.push(sound);
    }
    return choices.length ? pickFresh(choices) : null;
  }

  function keywordMatch(text) {
    // Tier 1: keyword/phrase scoring across every sound.
    const best = bestKeywordMatch(text);
    if (best) return { matched: best, reason: best.reason || best.trigger.replace(/\.?$/, '.') };

    // Tier 2: sentiment-based fallback — much better than pure random.
    const sentiment = sentimentMatch(text);
    if (sentiment) return sentiment;

    // No clear cue; the caller can use a light accompaniment.
    return { matched: null, reason: '' };
  }

  function localMatch(transcript, context) {
    const current = keywordMatch(transcript);
    const followUp = /^(?:(?:and|but|then|so) )*(?:it happened again|it did|same thing|the same thing|again|me too|that too|我也是|又来了|又來了|再来一次|再來一次)(?: again)?$/.test(normalizeTitle(transcript));
    if (followUp) {
      for (let i = context.length - 1; i >= 0; i--) {
        const earlier = keywordMatch(context[i]);
        const beat = localBeat(context[i], earlier.matched);
        if (beat !== 'mundane') return { ...earlier, beat };
      }
    }
    return { ...current, beat: localBeat(transcript, current.matched) };
  }

  function localBeat(text, matched) {
    const group = groupForText(text);
    if (group) return group.beat;
    const cues = [
      ['awkward', /尴尬|尷尬|冷场|冷場|没人笑|沒人笑/],
      ['setback', /难过|難過|伤心|傷心|哭了|失[败敗]|[输輸]了|[摔掉丢丟]了|掉在|摔坏|摔壞|倒霉|没[赢贏]|沒[赢贏]/],
      ['win', /[赢贏]了|成功了|[开開]心|太棒了|做到了|真厉害|真厲害|恭喜/],
      ['surprise', /没想到|沒想到|天[啊哪]|不可能|居然|竟然/],
      ['waiting', /等了|好慢|无聊|無聊/],
      ['suspense', /[紧緊][张張]|好怕|害怕|祝我好运|祝我好運/],
      ['chaos', /[乱亂]套|一[团團][乱亂]|太离谱|太離譜/],
      ['bravado', /看我的|太[简簡][单單]了|我最[强強]/],
      ['literal', /\b(funeral|grie(f|ving)|died|passed away|hospital|depressed|heartbroken)\b/i],
      ['awkward', /\b(awkward|silence|embarrass\w*|nobody laughed|left me on read|wrong chat|wrong person)\b/i],
      ['setback', /\b(sad|disappointed|dropped|spilled|forgot|lost|failed|missed|ruined|burnt|flopped|ran out)\b/i],
      ['bravado', /\b(watch this|i got this|best ever|too easy|built different|genius|legend|flex)\b/i],
      ['waiting', /\b(waiting|forever|still loading|bored|taking ages|any minute)\b/i],
      ['win', /\b(finally|won|finished|nailed|managed|did it|happy|excited|proud|yay)\b/i],
      ['surprise', /\b(wait what|surpris\w*|unexpected|shocked|plot twist|oh my gosh|no way)\b/i],
      ['chaos', /\b(chaos|chaotic|absurd|ridiculous|mess|wild|everywhere|somehow)\b/i],
      ['suspense', /\b(nervous|deadline|about to|suspense|here goes|wish me luck)\b/i],
      ['mundane', /\b(socks|laundry|email|dishes|breakfast|toothbrush|groceries|sandwich|coffee)\b/i]
    ];
    const beat = cues.find(([, pattern]) => pattern.test(text))?.[0];
    if (beat) return beat;
    if (matched && (scoreSound(text, matched) >= 2 || /\b(angry|furious|frustrated|hungry|starving|terrified|creepy|glitched|crashed)\b/i.test(text))) return 'literal';
    return 'mundane';
  }

  // Lightweight sentiment routing for inputs that miss every keyword.
  // Picks a sound that matches the emotional tone instead of going random.
  function sentimentMatch(text) {
    const t = ' ' + text.toLowerCase() + ' ';
    const has = (re) => re.test(t);

    const buckets = [
      // [test, sound slug, reason]
      [/\b(happy|excited|stoked|thrilled|pumped|hyped|love|loved|loving|great|good|nice|wonderful|yay|yes+|woohoo|let'?s? go)\b/,
       "ahhhhh-1663858639507", "Felt the joy in your message — hype response engaged."],
      [/\b(sad|cry|crying|cried|tear|tears|depress\w*|miserable|lonely|alone|hurt|hurts|miss|missed|missing|broken|heartbroken)\b/,
       "sad-violin-1642637531345", "Feels detected — cueing the violins."],
      [/\b(angry|mad|furious|pissed|rage|raging|hate|hated|annoyed|frustrat\w*)\b/,
       "get-out-tuco-1713706345464", "Big mad energy — kicking it out, Tuco-style."],
      [/\b(wait what|huh|confus\w*|wait|weird|strange|wtf)\b/,
       "wait-what-1669059468952", "Couldn't tell what you meant — neither could I."],
      [/\b(hungry|starving|food|eat|ate|eating|snack|meal|breakfast|lunch|dinner)\b/,
       "minecraft-eating-1671129126604", "Heard food — *munch munch*."],
      [/\b(buy|bought|paid|pay|spend|spent|expensive|cheap|broke|cash|money|dollar|price|cost)\b/,
       "apple-pay-1747322427448", "Money words detected — Apple Pay says yes."],
      [/\b(error|bug|broke|broken|crash\w*|glitch\w*|fail\w*|stopped working|not working)\b/,
       "error-1669062015100", "Sounds like something broke."],
      [/\b(scared|afraid|terrif\w*|creep\w*|spook\w*|haunt\w*|ghost|nightmare)\b/,
       "fnaf-music-box-1-minute-1684885636708", "Spooky vibes — something is watching."],
      [/\b(boring|bored|meh|whatever|fine|tired|exhaust\w*)\b/,
       "we-do-not-care-1670161970808", "Felt that flat energy — we do not care."],
    ];

    for (const [re, slug, reason] of buckets) {
      if (has(re)) {
        const i = idxOf(slug);
        if (i >= 0) return { matched: SOUNDS[i], reason };
      }
    }
    return null;
  }

  function direct(transcript, context = []) {
    const chinese = isChinese(transcript);
    const requested = normalizeTitle(transcript).replace(/^(?:play (?:the sound )?|[请請]?播放\s*)/, '');
    const named = SOUNDS.find(sound => normalizeTitle(sound.name) === requested)
      || SOUNDS.find(sound => sound.aliases?.some(alias => normalizeTitle(alias) === requested.replace(/^the /, '')));
    if (named && (requested !== 'lol' || /^(play\s|[请請]?播放)/i.test(transcript.trim()))) {
      return { matched: named, reason: chinese ? "这是你点的音效。" : "You asked for this sound." };
    }
    for (const word of transcript.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) {
      const sound = soundsByMention.get(word);
      if (sound) return { matched: sound, reason: chinese ? `你提到了 ${word}。` : `You mentioned “${word}”.` };
    }
    if (isLaughing(transcript) || /^(?:[哈嘿呵]\s*){2,}$/.test(normalizeTitle(transcript))) {
      const laugh = pickFresh(laughSounds);
      return { matched: laugh, reason: chinese ? chineseReactions.laugh : "Heard you laughing." };
    }
    return spokenReply(transcript, context[context.length - 1]);
  }

  function finish({ matched, reason, beat }, transcript = '') {
    const group = groupForText(transcript) || specific.find(entry => entry.beat === beat);
    let options;
    if (group) {
      options = SOUNDS.filter(sound => group.names.includes(sound.name));
    } else if (beat === 'mundane') {
      options = calm;
    } else {
      options = SOUNDS.filter(sound => !sound.requestOnly && !specificNames.has(sound.name) && !comebackNames.has(sound.name)
        && (sound === matched || sound.beats?.includes(beat)));
    }
    if (!options.length) options = calm;
    if (options.length === 1 && history.some(item => item.sound.slug === options[0].slug)) {
      options = options.concat(calm);
    }
    const chosen = pickFresh(options);
    if (chosen !== matched || !reason) {
      reason = calmNames.has(chosen.name)
        ? (isChinese(transcript) ? '轻轻配个音。' : 'A light sound for an everyday moment.')
        : chosen.trigger;
    }
    matched = chosen;
    if (isChinese(transcript) && !isChinese(reason)) {
      reason = chineseReactions[beat] || '这句配上这个音效正合适。';
    }
    return { matched, reason };
  }

  return { direct, localMatch, finish };
}
