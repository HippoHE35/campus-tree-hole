/**
 * 演示内容（种子数据源）
 * ------------------------------------------------------------------
 * 「树洞」是面向所有人的匿名倾诉平台，所以演示内容覆盖各类人群和处境：
 * 职场、亲密关系、家庭、独居、失眠、宠物、旅行、自我怀疑、身体、
 * 友情、搬家、考证、生病、省钱、陌生人善意、副业、雨天、父母老去……
 *
 * 两个脚本共用这一份数据：
 *   seed-demo.mjs   清空后重新灌一遍（本地开发用）
 *   seed-extra.mjs  只把 fresh 的新增内容追加到线上（保留已有内容）
 *
 * fresh 标记的条目 = 2026-12-10 新增的那批「面向所有人」的示例。
 */

/**
 * 演示帖子
 * @type {{content: string, imageUrl?: string, ago: number, fresh?: boolean}[]}
 */
export const DEMO_POSTS = [
  /* ---------- 原有内容（保留） ---------- */
  {
    content:
      '今天食堂的阿姨多给了我一个鸡腿，说我太瘦了。偷偷记一下，今天也算被温柔对待的一天。',
    ago: 12,
  },
  {
    content: '图书馆四楼那个位置被占了，那是我踩点找到的最佳光线角度。算了，坐窗边也一样。',
    imageUrl: 'https://placehold.co/600x800/EDF2EF/3E8168?text=library',
    ago: 48,
  },
  {
    content: '暗恋了三个月的人今天跟我说话了。他说的是「借支笔」。但我记了一整天。',
    ago: 95,
  },
  {
    content:
      '期末周的书堆得比人高，走廊尽头的落地窗刚好能看见夕阳。我在那里站了十分钟，谁也没告诉。',
    imageUrl: 'https://placehold.co/600x600/F8F1E7/D89A52?text=sunset',
    ago: 160,
  },
  {
    content:
      '在朋友圈发了一条动态，三分钟没人点赞，五分钟后自己删了。原来我不是不想被看见。',
    ago: 300,
  },
  {
    content: '宿舍室友今天半夜给我带了一份夜宵。我们谁都没说话，但那盒饭是热的。',
    ago: 520,
  },
  {
    content: '被现在的自己讨厌，但好像也只能先这样了。明天继续。',
    ago: 900,
  },
  {
    content: '好像有点想家了。给妈妈打了个电话，说的是「挺好的」。',
    imageUrl: 'https://placehold.co/600x900/EAF1F5/4F819F?text=home',
    ago: 1500,
  },
  {
    content: '篮球场有个小孩在学运球，笑得很大声。站在旁边看了一会儿，很治愈。',
    ago: 2200,
  },
  {
    content: '如果可以重来一次，我还是会在那排靠窗的座位上遇见你。',
    ago: 3000,
  },

  /* ---------- 新增：面向所有人的示例 ---------- */
  {
    fresh: true,
    content:
      '今天又是我最后一个走。关灯的时候看了眼工位，桌上那盆绿萝三个月没人浇水，居然还活着。有点羡慕它。',
    ago: 140,
  },
  {
    fresh: true,
    content: '分开第七天。我把它的碗收进柜子的时候手抖了一下。明明是我先说放下的。',
    ago: 260,
  },
  {
    fresh: true,
    content:
      '我爸第一次用我教他的方法视频通话，我讲了半天他根本没学会。但他举着手机说「这样就行是吧」，我听见他那边有回声，鼻子就酸了。',
    ago: 430,
  },
  {
    fresh: true,
    content: '在这座城市第七年，还是没交到能一起吃火锅的朋友。冰箱里只有半袋速冻饺子。',
    ago: 680,
  },
  {
    fresh: true,
    content: '凌晨三点半，楼下便利店的灯还亮着。我盯着天花板想，如果明天醒来一切都好了该多好。可我知道不会。',
    ago: 1450,
  },
  {
    fresh: true,
    content: '猫今天第一次主动靠过来睡。我一动没动坐了四十分钟，腿麻了也没敢动。',
    imageUrl: 'https://placehold.co/600x600/F0EBE4/C89A6B?text=cat',
    ago: 1900,
  },
  {
    fresh: true,
    content:
      '一个人去了趟一直想去的海边。站在浪边上并没有想象中激动，就是觉得风很舒服。原来有些地方自己去就行了。',
    imageUrl: 'https://placehold.co/600x900/E4EEF2/4F819F?text=sea',
    ago: 2600,
  },
  {
    fresh: true,
    content: '三十岁生日那天我一个人吃了碗面，加了两个蛋。回家路上想，这一年到底有没有往前走一点。想不出来。',
    ago: 3300,
  },
  {
    fresh: true,
    content: '体检报告上有三个箭头。医生说问题不大。我把报告折起来放进抽屉，第二天还是点了炸鸡。',
    ago: 4200,
  },
  {
    fresh: true,
    content: '我们以前一天能发二十条消息。现在一个月两条，还都是广告。也没吵架，就是慢慢不联系了。',
    ago: 5000,
  },
  {
    fresh: true,
    content: '搬完家最后锁门，站在走廊里看了三秒。六年的门牌号，就这么撕掉了。',
    imageUrl: 'https://placehold.co/600x800/EFEDE8/8A8073?text=door',
    ago: 5800,
  },
  {
    fresh: true,
    content: '考砸了。出来的时候下雨，我没带伞，在考场门口站了半小时。不是难过，是突然不知道该往哪走。',
    ago: 6600,
  },
  {
    fresh: true,
    content:
      '术后第三天，疼得睡不着。护士进来换药时说了句「你很勇敢」，我一下就哭了。原来陌生人一句话也能让人破防。',
    ago: 7400,
  },
  {
    fresh: true,
    content:
      '算了一下这个月开销，刨掉房租和还贷只剩四百。我把购物车清空了，然后下单了一束十九块九的花。',
    ago: 8200,
  },
  {
    fresh: true,
    content:
      '地铁上人很多，我抱着一个很重的纸箱差点摔倒，一整排人给我让出了位置。没人说话，但我记住了那一下。',
    ago: 9000,
  },
  {
    fresh: true,
    content: '白天上班，晚上做手账。周三凌晨两点剪完最后一刀，我忽然觉得这是我自己的一点点东西。',
    ago: 9800,
  },
  {
    fresh: true,
    content: '今天一整天都在下雨。我没带伞，在便利店门口站了十分钟看着雨发呆。原来发呆也不一定非要有意义。',
    ago: 10600,
  },
  {
    fresh: true,
    content: '回家的时候发现我爸开始用放大镜看手机了。他没提，我也没问。',
    imageUrl: 'https://placehold.co/600x600/EAEDEF/6E6A73?text=home',
    ago: 11400,
  },
  {
    // 一条典型的「广告帖」——配合下面的举报记录，
    // 用来演示「用户举报 → 后台待处理 → 判定成立删除原帖」的完整链路
    fresh: true,
    content:
      '【转让】市中心两室一厅，近地铁，家具齐全，价格面议，有意私聊，加微信同号 abc123。',
    ago: 2900,
  },
]

/**
 * 演示评论
 * postIndex 指向 DEMO_POSTS 的下标；不写就是挂到第 0 条
 * @type {{content: string, ago: number, postIndex?: number, fresh?: boolean}[]}
 */
export const DEMO_COMMENTS = [
  /* ---------- 原有内容（保留） ---------- */
  { content: '看到这条也被治愈了，谢谢你。', ago: 8 },
  { content: '阿姨都看出你瘦了，说明真的该多吃点。', ago: 5 },
  { content: '在的，给你比个大拇指。', ago: 2 },

  /* ---------- 新增 ---------- */
  { fresh: true, postIndex: 10, content: '绿萝是最好养的植物，不用浇水也能活。你也行。', ago: 130 },
  { fresh: true, postIndex: 10, content: '最后一个走的人，通常也是最不想说话的那个。辛苦了。', ago: 120 },
  { fresh: true, postIndex: 11, content: '碗先别收进柜子，放桌上。想它的时候能看见。', ago: 250 },
  { fresh: true, postIndex: 12, content: '你听见的那个回声，是他在等你说话。', ago: 420 },
  { fresh: true, postIndex: 13, content: '半袋饺子也是一顿。吃完记得放个歌。', ago: 660 },
  { fresh: true, postIndex: 14, content: '三点了，去喝口热的。哪怕是白开水。', ago: 1400 },
  { fresh: true, postIndex: 15, content: '猫知道谁对它好。它也知道的。', ago: 1880 },
  { fresh: true, postIndex: 16, content: '一个人去也很好，不用迁就别人的节奏。', ago: 2560 },
  { fresh: true, postIndex: 17, content: '两个蛋不算多。三十岁没有标准答案。', ago: 3260 },
  { fresh: true, postIndex: 18, content: '明天少吃一口炸鸡，报告就少一个箭头。', ago: 4150 },
  { fresh: true, postIndex: 19, content: '不联系了也不叫失去，叫各自过得好。', ago: 4950 },
  { fresh: true, postIndex: 20, content: '门牌号撕了，门牌上的人还在。', ago: 5750 },
  { fresh: true, postIndex: 21, content: '不知道往哪走的时候，就先别走。站着也行。', ago: 6550 },
  { fresh: true, postIndex: 22, content: '「你很勇敢」这句我要记很久。', ago: 7350 },
  { fresh: true, postIndex: 23, content: '十九块九的花也是花。开心就值。', ago: 8150 },
  { fresh: true, postIndex: 24, content: '陌生人让的那一下，比熟人说的十句都管用。', ago: 8950 },
  { fresh: true, postIndex: 25, content: '凌晨两点做出来的东西，是最真的。', ago: 9750 },
  { fresh: true, postIndex: 26, content: '发呆十分钟也是十分钟。', ago: 10550 },
  { fresh: true, postIndex: 27, content: '放大镜这个细节看得人心里一紧。', ago: 11350 },
]

/**
 * 演示举报
 * 用「帖子内容里包含的关键词」定位对应帖子，避免写死 id
 * @type {{match: string, reason: string, status: 'open' | 'handled', ago: number, fresh?: boolean}[]}
 */
export const DEMO_REPORTS = [
  /* ---------- 原有内容（保留） ---------- */
  { match: '今天食堂的阿姨', reason: '垃圾广告：正文里夹带外部链接', status: 'handled', ago: 3000 },
  { match: '图书馆四楼那个位置', reason: '辱骂攻击：评论区出现人身攻击', status: 'open', ago: 2500 },
  { match: '暗恋了三个月', reason: '疑似泄露他人隐私信息', status: 'open', ago: 2000 },

  /* ---------- 新增 ---------- */
  { fresh: true, match: '【转让】市中心两室一厅', reason: '垃圾广告：疑似发布商业广告', status: 'open', ago: 1800 },
]
