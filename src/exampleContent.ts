import { App } from 'obsidian'
import type { MaziSettings } from './settings'
import { countWords } from './utils/wordCount'
import {
  buildSectionBody,
  buildVolumeHeader,
  OUTLINE_LINK_FIELD,
  VOLUME_OUTLINE_FILENAME
} from './utils/volumeOutline'
import { normalizeVaultPath } from './project'

/**
 * 初始化向导自动铺入的一整套「演示示例」——虚构作品《青岚记》。
 *
 * 由独立的生成脚本移植而来，改为使用 Obsidian Vault API，并具备三点关键性质：
 * 1. 路径跟随 settings：所有文件写到当前项目配置的实际路径，而不是硬编码「小说/」；
 * 2. 幂等：目标文件已存在就跳过，绝不覆盖用户自己的内容（reset 后路径被清空，
 *    再次初始化即可完整重建整套示例）；
 * 3. 日期动态：热力图、伏笔、待办、快照等按生成当天计算。
 *
 * 示例作品《青岚记》全部为虚构，与任何真实项目、真实配置无关。
 */

export interface ExampleGenerateResult {
  created: number
  skipped: number
  chapters: number
  words: number
}

interface WriteCtx {
  app: App
  created: number
  skipped: number
}

/** 逐级建目录：createFolder 不会自动建父级 */
async function ensureFolder(app: App, path: string): Promise<void> {
  const target = normalizeVaultPath(path)
  if (!target) return
  let current = ''
  for (const part of target.split('/')) {
    current = current ? `${current}/${part}` : part
    if (!app.vault.getAbstractFileByPath(current)) {
      try {
        await app.vault.createFolder(current)
      } catch {
        if (!app.vault.getAbstractFileByPath(current)) throw new Error(`无法创建目录：${current}`)
      }
    }
  }
}

/** 写文件；已存在则跳过并计数，不覆盖 */
async function write(ctx: WriteCtx, path: string, content: string): Promise<void> {
  const full = normalizeVaultPath(path)
  if (!full) return
  if (ctx.app.vault.getAbstractFileByPath(full)) {
    ctx.skipped++
    return
  }
  const dir = full.slice(0, full.lastIndexOf('/'))
  if (dir) await ensureFolder(ctx.app, dir)
  await ctx.app.vault.create(full, content)
  ctx.created++
}

const J = (x: unknown): string => JSON.stringify(x, null, 2)
function block(name: string, payload: unknown): string {
  return '```' + name + '\n' + J(payload) + '\n```\n'
}
function fm(lines: string[]): string {
  return '---\n' + lines.join('\n') + '\n---\n\n'
}
function yamlArr(a: string[]): string {
  return '[' + a.map((s) => '"' + String(s).replace(/"/g, '\\"') + '"').join(', ') + ']'
}
function bodyText(title: string, paras: string[]): string {
  return '# ' + title + '\n\n' + paras.map((p) => '　　' + p).join('\n\n') + '\n'
}
function dkey(d: Date): string {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

interface ChapterDef {
  file: string
  title: string
  pov: string
  characters: string[]
  scenes: string[]
  items: string[]
  status: string
  summary: string
  plot: string[]
  foreshadow: string[]
  paras: string[]
}

const VOLUMES: { name: string; chapters: ChapterDef[] }[] = [
  {
    name: '001-第一卷 青岚初起',
    chapters: [
      {
        file: '001-雨夜来客', title: '雨夜来客', pov: '沈砚',
        characters: ['沈砚', '阿槿'], scenes: ['旧灯铺', '青岚渡口'], items: ['铜灯'],
        status: '已完成',
        summary: '雨夜里一位不报姓名的客人送来一盏旧铜灯，灯底刻着半个「沈」字。',
        plot: ['雨夜、闭店前的一盏灯', '来客留下铜灯与一句没头没尾的话', '沈砚发现灯底刻字'],
        foreshadow: ['铜灯底部那半个字', '来客袖口的青色绸缎'],
        paras: [
          '雨是傍晚落下来的，先打在河面，再漫过青石阶，最后才爬进旧灯铺的门槛。沈砚把最后一只竹骨灯罩挂好，抬头时，檐下的水线已经连成一片。',
          '阿槿蹲在门边数铜钱，数到第七枚就停了，说：「师父，今日只卖出两盏。」沈砚嗯了一声，伸手去摘那盏挂了十几年的铜灯——灯身发暗，灯座却被人擦得发亮，像常有人握着它。',
          '门外有人收伞。来客不报姓名，只把个油布包搁在柜上，说：「这盏灯，该还了。」布包里是一盏同制的铜灯，灯底朝上，刻着半个字，笔画停在「沈」的中间。',
          '沈砚再抬头，伞已经走远，雨里只剩一截青色衣角。阿槿问要不要追，他摇摇头，把灯翻过来又翻回去，忽然觉得这铺子里所有的光都矮了一寸。',
          '那一夜他没关门。灯芯烧到天亮，照着柜台上两盏并排的铜灯，像两个人对坐，谁也不肯先开口。'
        ]
      },
      {
        file: '002-旧灯与信', title: '旧灯与信', pov: '沈砚',
        characters: ['沈砚', '顾长风', '阿槿'], scenes: ['旧灯铺'], items: ['铜灯', '半封残信'],
        status: '已完成',
        summary: '铜灯夹层里掉出半封残信，老捕快顾长风一眼认出笔迹。',
        plot: ['拆灯清理时发现夹层', '残信只剩后半页，落款被水洇掉', '顾长风来访，认出笔迹却不肯说破'],
        foreshadow: ['被水洇掉的落款', '顾长风与沈父的旧交'],
        paras: [
          '第二日天放晴，沈砚把两盏铜灯并排摆在窗下，拿细竹签一点点挑灯座里的陈灰。挑到第三下，竹签忽然落空——灯座是空心的，里头卷着半页纸。',
          '纸只剩后半封，字迹瘦硬，写的是「灯不必点，人自会来」，末尾落款被水洇成一团淡墨，怎么也辨不出。阿槿凑过来看，说这字像铺子里那本旧账的笔迹。',
          '午后顾长风来讨一盏灯油。老捕快在门槛上站了很久，目光落在那半页纸上，手里的烟杆敲了敲柜角，只说：「这纸是府里发的，二十年前那种。」',
          '沈砚问他认不认得字。顾长风把烟杆别回腰间，笑了一下：「认得又如何，写这字的人，早就不在青岚镇了。」说完便走，连找的零钱都没拿。',
          '那天夜里，沈砚把残信夹回灯座，又把灯挂回檐下。风一过，两盏灯轻轻相碰，声音像谁在很远的地方叩门。'
        ]
      },
      {
        file: '003-渡口之约', title: '渡口之约', pov: '林晚照',
        characters: ['林晚照', '沈砚'], scenes: ['青岚渡口'], items: ['铜灯'],
        status: '已完成',
        summary: '林晚照在渡口等到沈砚，两人约定一同查清灯与信的来历。',
        plot: ['巡夜的林晚照在渡口拦下沈砚', '两人核对各自听来的旧事', '约定分开查：一个查人，一个查灯'],
        foreshadow: ['渡口盟约的旧例', '林晚照袖中那枚旧牌'],
        paras: [
          '青岚渡口的夜雾比镇上厚。林晚照提着巡灯站在石阶尽头，看见沈砚抱着个布包走来，先把灯举高了一些，照见他的脸，才把灯放低。',
          '「你父亲那盏灯，我小时候见过。」她说，「不是在这镇上，是在府里的库房。」沈砚没接话，只把铜灯递过去。她翻过灯底，指腹在半个字上停了停，像在摸一道旧疤。',
          '两人沿着河走了一段。她说近年渡口夜里常有人卸货，卸的不是布也不是米；他说铺子里那半页纸，写的是「灯不必点，人自会来」。雾把声音压得很低，反倒听得清。',
          '临分手时她讲了个旧例：青岚镇从前有个「渡口盟约」，两家共守一盏灯，谁家灯灭，另一家就得替它把人找回来。「要是这规矩还算数，」她说，「你查灯，我查人。」',
          '沈砚回到铺子时天快亮了。他把灯点上，第一次觉得这光不是照着屋子，是照着一条要走的路。'
        ]
      }
    ]
  },
  {
    name: '002-第二卷 山雨欲来',
    chapters: [
      {
        file: '004-断桥', title: '断桥', pov: '沈砚',
        characters: ['沈砚', '阿槿', '谢无咎'], scenes: ['城隍戏台', '青岚渡口'], items: ['半封残信'],
        status: '已完成',
        summary: '西桥夜里断了半边，谢无咎在戏台边现身，话里句句带灯。',
        plot: ['西桥无故断塌，渡口改道', '谢无咎在戏台边送来一匹青绸', '阿槿夜里不见人影'],
        foreshadow: ['阿槿夜里去了哪里', '青绸与雨夜来客的衣角'],
        paras: [
          '西桥是三更断的。没人听见响，第二天清早只看见半截桥板斜插在河里，断口平整得不像水冲的。渡口因此改到下游，货船排成长龙，镇上人人都说这是老桥自己累了。',
          '沈砚去看时，谢无咎正站在城隍戏台的檐影里，手里一匹青绸，颜色他见过——雨夜那截衣角。「沈师傅，」那人笑得很客气，「桥断了，灯就该往东边挪。我替你留了个铺面。」',
          '他没接那匹绸。谢无咎也不勉强，只把绸搭在戏台栏杆上，说了一句「灯不必点，人自会来」，转身走进人群。那句话像从半页残信上直接揭下来的。',
          '回到铺子才发现阿槿不在。灶是凉的，学徒的围裙叠得整整齐齐搁在凳上，人却一夜没回。沈砚坐在门口等到天亮，第一次留意到，这孩子从没说过自己家住哪儿。',
          '他把残信摊在灯下，忽然明白那半句话不是邀约，是催促。'
        ]
      },
      {
        file: '005-故人姓沈', title: '故人姓沈', pov: '顾长风',
        characters: ['顾长风', '林晚照', '沈砚'], scenes: ['顾家旧宅'], items: ['半封残信', '铜灯'],
        status: '写中',
        summary: '顾长风在旧宅里承认：二十年前写那封信的人，正是沈砚之父。',
        plot: ['林晚照拿旧牌换开顾家旧宅的门', '顾长风交出当年案卷的抄页', '承认笔迹来历，并说出「灯籍」二字'],
        foreshadow: ['灯籍上被划掉的名字', '顾长风为何扣下案卷'],
        paras: [
          '顾家旧宅多年没人住，门轴却上过油。林晚照把袖里那枚旧牌搁在门房窗台，里头静了片刻，门就开了。顾长风坐在天井的藤椅上，像早知道他们会来。',
          '他没寒暄，从怀里取出几页发脆的抄纸，摊在石桌上。纸上是二十年前府库失火的案卷，末尾一行批注，字迹瘦硬，与灯座里那半页一模一样。',
          '「写这字的人姓沈。」老捕快说，「他不是走了，是被从册子上划掉的。我当年奉命抄这份卷子，私自留了一页，扣到今天。」天井里风卷着落叶，他抬手按住纸角，指节发白。',
          '沈砚问册子叫什么。顾长风答得极轻：「灯籍。镇上每一盏灯、每一个守灯的人，都在上面。」说完便不肯再讲，只把抄页推过来，让他们自己看那被墨涂掉的一行。',
          '林晚照临走时回头看了一眼：藤椅上的老人仍旧坐着，烟杆没点，像在等一个迟了很多年的答复。'
        ]
      },
      {
        file: '006-灯下问刀', title: '灯下问刀', pov: '林晚照',
        characters: ['林晚照', '谢无咎', '沈砚'], scenes: ['旧灯铺'], items: ['铜灯'],
        status: '写中',
        summary: '谢无咎夜访灯铺，用一句旧约逼沈砚交出铜灯。',
        plot: ['谢无咎带人夜访', '搬出「渡口盟约」的另一半解释', '沈砚拒交，铜灯在推搡中被磕出暗格'],
        foreshadow: ['铜灯暗格里的东西', '盟约另一半由谁保管'],
        paras: [
          '谢无咎是带着两个人来的，却没带伞，也没带凶相。他站在灯铺中央，先夸了一句灯做得好，才慢慢说起「渡口盟约」：约上写明，灯归两家共守，若一家绝了后，另一家便可全数接管。',
          '「沈家早没人了，」他笑，「这灯放在这儿，是替别人看着。」沈砚没答，只把铜灯往自己这边挪了半寸。林晚照从门外进来，巡灯往柜上一搁，光把三个人的影子拉得一样长。',
          '推搡不过一瞬。铜灯磕在柜角，灯座里「咔」地一声，弹出个先前没发现的暗格——薄薄一片，空着，边缘却有新划痕，像里面的东西刚被取走不久。',
          '谢无咎脸上的笑淡了一瞬。他没再逼，只留下一句「春灯会见」，带人出门。雨又落起来，把门槛上的脚印冲得很干净。',
          '三个人谁都没说话。沈砚把暗格按回去，抬头看见檐下两盏灯，忽然想起父亲教他的第一件事：灯不怕被拿走，怕的是没人记得它为什么亮。'
        ]
      }
    ]
  },
  {
    name: '003-第三卷 云开见月',
    chapters: [
      {
        file: '007-归舟', title: '归舟', pov: '沈砚',
        characters: ['沈砚', '阿槿', '顾长风'], scenes: ['青岚渡口'], items: ['铜灯', '半封残信'],
        status: '已完成',
        summary: '阿槿随夜船归来，带回灯籍上被划掉那一页的去处。',
        plot: ['夜船靠岸，阿槿归铺', '交代自己去查灯籍下落', '顾长风证实抄页与案卷能对上'],
        foreshadow: ['春灯会那盏不点的灯'],
        paras: [
          '阿槿是随最后一班夜船回来的，衣角沾着河泥，怀里揣着个油纸包，人瘦了一圈，眼睛却亮。他没解释去了哪儿，只把纸包摊开：一页旧册的边角，上头是半行被墨涂掉的名字。',
          '「我爹从前也在册子上，」他说，「他让我别问，我就没问。这回我想自己问。」沈砚没责备，只端了碗热汤推过去，等他喝完才开口问那一页从哪来。',
          '答案是府库旧档的废纸堆，被当作引火纸卖到了下游的纸坊。阿槿在纸坊蹲了三夜，才从一捆待浸的纸里翻出这一角。纸上的墨涂得很厚，对着灯看，仍能辨出底下「沈」字的收笔。',
          '顾长风来验过，把抄页与这一角并在一处，断口严丝合缝。老人在灯下坐了很久，最后说：「那就不是失火，是有人想把这一页从镇上抹掉。」',
          '夜里河面很静。沈砚把两盏铜灯都点上了，光落在水面，被船影切成一段一段，又慢慢合拢。'
        ]
      },
      {
        file: '008-来年春', title: '来年春', pov: '林晚照',
        characters: ['林晚照', '沈砚', '谢无咎', '阿槿'], scenes: ['城隍戏台'], items: ['铜灯'],
        status: '未开始',
        summary: '春灯会前夜，戏台中央留了一盏不点的灯，众人等一个答复。',
        plot: ['春灯会布置，戏台中央空出一盏灯', '谢无咎送来请帖', '沈砚决定带上铜灯赴约'],
        foreshadow: ['春灯会那盏不点的灯', '请帖背面的字迹'],
        paras: [
          '春灯会前一日，戏台中央特意空出一盏位子，不挂灯、不点芯，只用红纸写了「留」字。镇上人问起，管事的只说照老规矩办，可谁也说不清是哪门子老规矩。',
          '傍晚谢无咎的请帖送到灯铺，帖子背面有一行小字，笔画瘦硬，和残信上那半句出自同一只手。沈砚把帖子翻来覆去看了三遍，最后搁在铜灯旁边，没说话。',
          '林晚照来时带着巡灯。她说戏台四周已经有人守着了，明的暗的都有；又说顾长风把那几页抄纸誊了一份，交给可靠的人收着。「明日不管谁来，」她讲，「总得有人把话说完。」',
          '阿槿把两盏铜灯擦得发亮，一趟趟搬到门口，又忍不住回头看。沈砚笑他，说灯又不会跑。孩子很认真地答：「上回就跑了一盏。」',
          '夜里镇上家家挂灯，只有戏台那一处空着。风从河上来，把红纸吹得轻轻作响，像有人在等一句迟了二十年的开场白。'
        ]
      }
    ]
  }
]

const CHARACTERS = [
  { name: '沈砚', gender: '男', age: '二十四', role: '主角', tags: ['主角', '灯匠', '青岚镇'],
    color: '#5B8FF9', summary: '守着旧灯铺的年轻灯匠，因一盏雨夜送回的铜灯卷入二十年前的旧案。',
    aliases: ['阿砚', '沈小师傅'], want: '查明父亲被从灯籍上划掉的原因', need: '学会把事分给别人一起扛',
    relations: [{ target: '林晚照', type: '旧识', note: '渡口盟约的另一半' }, { target: '阿槿', type: '师徒' }],
    bio: '生在灯铺，长在灯铺。父亲失踪那年他七岁，只记得那人临走前把檐下的铜灯擦了一遍。此后跟着镇上的老匠人学制灯，十六岁接下铺面，话不多，手上功夫稳。' },
  { name: '林晚照', gender: '女', age: '二十六', role: '主要角色', tags: ['巡夜人', '渡口'],
    color: '#5AD8A6', summary: '青岚镇的巡夜人，手里有一枚能开顾家旧宅门的旧牌。',
    aliases: ['林巡夜'], want: '弄清渡口盟约到底约束了谁', need: '别总替别人先把答案藏起来',
    relations: [{ target: '沈砚', type: '旧识', note: '小时候在府库见过那盏灯' }, { target: '顾长风', type: '前辈' }],
    bio: '自幼在渡口长大，夜里提灯巡街，认得镇上每一条巷子的脚步声。父亲曾是守灯人之一，留下的旧牌她从不离身，却很少提起它的用处。' },
  { name: '顾长风', gender: '男', age: '五十八', role: '配角', tags: ['老捕快', '案卷'],
    color: '#F6BD16', summary: '退了役的老捕快，私扣了二十年前府库失火案卷的一页抄纸。',
    aliases: ['顾老'], want: '把当年没说完的话说完', need: '承认沉默也是一种包庇',
    relations: [{ target: '沈砚', type: '故人之子' }, { target: '林晚照', type: '前辈' }],
    bio: '在府衙当了三十年差，最后一次办的是府库失火。结案那年他辞了职，搬到旧宅独居，烟杆常年不点。镇上人说他糊涂了，只有他自己知道那页纸压在哪儿。' },
  { name: '阿槿', gender: '男', age: '十五', role: '配角', tags: ['学徒', '灯铺'],
    color: '#945FB9', summary: '灯铺学徒，父亲的名字也曾出现在灯籍上。',
    aliases: ['小槿'], want: '自己把父亲的那一页找回来', need: '明白不必一个人去冒险',
    relations: [{ target: '沈砚', type: '师徒' }],
    bio: '三年前被送到灯铺学手艺，手脚勤快，话极少。每逢初一十五会消失一整夜，回来时袖口总带着河泥。沈砚从不追问，他也从不解释。' },
  { name: '谢无咎', gender: '男', age: '三十三', role: '对手', tags: ['绸缎商', '青绸'],
    color: '#E8684A', summary: '外来的绸缎商，对渡口盟约与灯籍熟得过分。',
    aliases: ['谢老板'], want: '接管镇上所有旧灯', need: '承认自己也在被人当灯使',
    relations: [{ target: '沈砚', type: '对峙' }],
    bio: '半年前在东街盘下绸缎铺，出手阔绰，从不赊账。说话总留半句，最爱讲「规矩」。镇上没人见过他的家眷，也没人见过他夜里熄灯。' }
]

const DICT = [
  { name: '青岚镇', category: '地点', tags: ['水乡', '灯'], parent: '', relatedCharacters: ['沈砚', '林晚照'], aliases: ['岚镇'],
    desc: '依青岚河而建的旧镇，以制灯与春灯会闻名。镇上人家门前都挂一盏灯，据说这规矩来自早年的渡口盟约。' },
  { name: '旧灯铺', category: '场景', tags: ['灯铺', '主角'], parent: '青岚镇', relatedCharacters: ['沈砚', '阿槿'], aliases: ['沈家灯铺'],
    desc: '沈家传了三代的铺面，檐下常年挂着两盏铜灯。后堂有一张没上漆的旧案台，谁也不知道是哪年添的。' },
  { name: '灯籍', category: '术语', tags: ['旧案', '册子'], parent: '', relatedCharacters: ['顾长风'], aliases: ['守灯册'],
    desc: '旧时登记镇上每一盏灯与每一位守灯人的册子。二十年前府库失火后，册子中的一页被墨涂去，册子本身也不知去向。' },
  { name: '渡口盟约', category: '历史', tags: ['旧例', '盟约'], parent: '青岚镇', relatedCharacters: ['林晚照', '沈砚'], aliases: ['共灯之约'],
    desc: '两家共守一盏灯的旧例：谁家灯灭，另一家须替它把人找回来。约文分作两半，各存一半，镇上已很少有人记得全文。' },
  { name: '照夜灯制', category: '功法', tags: ['手艺', '灯'], parent: '旧灯铺', relatedCharacters: ['沈砚'], aliases: ['照夜法'],
    desc: '沈家制灯的老法子，讲究灯座中空、灯芯双股。外人只当是省油，其实中空处原是留着放东西的。' }
]

const EVENTS = [
  { name: '雨夜送信', date: '景和十二年·三月初七', order: 1, status: '已发生', location: '旧灯铺', involved: ['沈砚', '阿槿'], tags: ['开端', '铜灯'],
    detail: '一名不报姓名的来客在雨夜送回一盏铜灯，灯底刻着半个「沈」字，成为全书的引子。' },
  { name: '府库失火', date: '景和前二十年·冬', order: 2, status: '已发生', location: '府城库房', involved: ['顾长风'], tags: ['旧案', '灯籍'],
    detail: '二十年前的旧案。案卷匆匆结案，灯籍中的一页被墨涂去，顾长风私自留下一页抄纸。' },
  { name: '西桥断塌', date: '景和十二年·四月初二', order: 3, status: '已发生', location: '青岚渡口', involved: ['沈砚', '谢无咎'], tags: ['转折'],
    detail: '西桥三更断塌，渡口改道。断口平整得不似水患，谢无咎随即在戏台边现身。' },
  { name: '春灯会', date: '景和十三年·正月十五', order: 4, status: '未开始', location: '城隍戏台', involved: ['沈砚', '林晚照', '谢无咎'], tags: ['终局', '伏笔回收'],
    detail: '戏台中央留一盏不点的灯，各方将在这一夜把二十年前的话说完。' }
]

const SCENES = [
  { name: '青岚渡口', category: '自然景观', timeOfDay: '夜', environment: '石阶、河雾、泊船', atmosphere: '湿冷、安静', relatedCharacters: ['林晚照', '沈砚'], relatedChapters: ['003-渡口之约', '007-归舟'], map: '',
    desc: '镇东的旧渡口，夜雾比别处厚。石阶尽头有一盏常年不灭的巡灯。' },
  { name: '旧灯铺', category: '建筑内景', timeOfDay: '傍晚', environment: '竹骨灯罩、旧案台、檐下铜灯', atmosphere: '暖而陈旧', relatedCharacters: ['沈砚', '阿槿'], relatedChapters: ['001-雨夜来客', '002-旧灯与信', '006-灯下问刀'], map: '',
    desc: '沈家传了三代的铺面。檐下那两盏铜灯，一盏是原来的，一盏是雨夜送回来的。' },
  { name: '城隍戏台', category: '建筑内景', timeOfDay: '夜', environment: '戏台、红灯、空出的灯位', atmosphere: '热闹里藏着空', relatedCharacters: ['谢无咎', '林晚照'], relatedChapters: ['004-断桥', '008-来年春'], map: '',
    desc: '春灯会的核心。台中央特意留一盏不点的灯，红纸上只写一个「留」字。' },
  { name: '顾家旧宅', category: '建筑内景', timeOfDay: '午后', environment: '天井、藤椅、石桌', atmosphere: '尘封、克制', relatedCharacters: ['顾长风', '林晚照'], relatedChapters: ['005-故人姓沈'], map: '',
    desc: '多年无人居住，门轴却常上油。旧牌能开这扇门。' }
]

const ITEMS = [
  { name: '铜灯', category: '信物', owner: '沈砚', appearance: '灯身发暗，灯座被擦得发亮', ability: '灯座中空，另有暗格', relatedCharacters: ['沈砚', '林晚照'],
    desc: '全书最要紧的物件。雨夜送回的那一盏，灯底刻着半个「沈」字。' },
  { name: '半封残信', category: '信物', owner: '沈砚', appearance: '只剩后半页，落款被水洇掉', ability: '写有「灯不必点，人自会来」', relatedCharacters: ['沈砚', '顾长风'],
    desc: '从铜灯夹层里掉出来的半页纸，字迹与二十年前案卷批注一致。' },
  { name: '青瓷灯芯', category: '其他', owner: '阿槿', appearance: '双股，釉色偏青', ability: '照夜灯制所用的老灯芯', relatedCharacters: ['阿槿'],
    desc: '阿槿随身带着的一小截灯芯，据他说「点起来不晃眼」。' }
]

const MANUSCRIPTS = [
  { name: '01-一句话梗概', text: '一盏被送回旧灯铺的铜灯，让年轻灯匠翻出二十年前被人从册子上划掉的名字。' },
  { name: '02-一段式梗概', text: '青岚镇守灯人沈砚在雨夜收到一盏旧铜灯，灯底刻着半个沈字。他顺着灯座里的半封残信查下去，发现父亲并非失踪，而是被从「灯籍」上抹去。巡夜人林晚照握着渡口盟约的另一半，老捕快顾长风扣着当年的案卷抄页，绸缎商谢无咎则想赶在春灯会前接管所有旧灯。众人最终在戏台中央那盏不点的灯下，把二十年前没说完的话说完。' },
  { name: '03-人物小传', text: '沈砚：话少，手上稳，怕的是灯亮着却没人记得为什么。\n\n林晚照：认得镇上每一条巷子的脚步声，习惯先把答案藏一半。\n\n顾长风：烟杆常年不点，压着一页纸压了二十年。\n\n阿槿：每初一十五消失一整夜，回来时袖口带河泥。\n\n谢无咎：说话总留半句，最爱讲「规矩」。' }
]

/**
 * 生成「示例导览」正文（不含 frontmatter）。
 * 已从示例文件生成流程中独立出来：导览与使用手册合并为项目根目录的同一个文档，
 * 由 ProjectService.writeSystemReadme() 统一写入，这里只负责产出导览这一段。
 * 路径全部跟随当前项目配置。
 */
export function guideIntroContent(settings: MaziSettings): string {
  const p = (key: keyof MaziSettings): string => normalizeVaultPath(String(settings[key] ?? ''))
  const chapterRoot = p('chapterRoot') || '小说/05-正文'
  const outlineRoot = p('outlineRoot') || '小说/01-大纲'
  const characterFolder = p('characterFolder') || '小说/03-角色'
  const assetFolder = p('assetFolder') || '小说/04-素材'
  const dictionaryRoot = p('dictionaryRoot') || '小说/02-设定'
  const eventRoot = p('eventRoot') || '小说/08-事件'
  const sceneRoot = p('sceneRoot') || '小说/06-场景'
  const itemRoot = p('itemRoot') || '小说/07-物品'
  const snowflakeFolder = p('snowflakeFolder') || '小说/10-雪花'
  const mapRoot = p('mapRoot') || '小说/09-地图'
  const exportRoot = p('exportRoot') || '小说/12-导出'
  const recycleBinRoot = p('recycleBinRoot') || '小说/14-回收站'
  const snapshotRoot = p('snapshotRoot') || '小说/13-快照'
  const q = (s: string): string => '`' + s + '`'

  return [
    '# 🧭 示例导览 · 虚构作品《青岚记》',
    '',
    '> [!info] 这是一套演示数据，不是你的稿件',
    '> 全库内容均为**虚构示例作品《青岚记》**（青岚镇、沈砚、林晚照、铜灯、灯籍……皆为杜撰），',
    '> 与任何真实项目、真实配置无关。插件设置里的项目名不会被改动。',
    '> 这套示例由「初始化向导」自动生成，用于演示各面板。看完后到「设置 → 第三方插件 → 码字助手 → 项目与初始化」点**清空并重来**，',
    '> 再跑一次初始化向导即可回到你自己的项目；示例文件会进操作系统回收站（可找回）。',
    '',
    '## 这套示例里有什么',
    '',
    '| 位置 | 内容 | 在哪个面板看 |',
    '| --- | --- | --- |',
    `| ${q(dictionaryRoot + '/')} | 5 条设定词条，含父子层级 | 设定/词条 |`,
    `| ${q(characterFolder + '/')} | 5 张角色卡（含关系、想要与需要） | 角色卡片、关系图谱、组织架构看板 |`,
    `| ${q(assetFolder + '/')} | 素材目录（空）：把头像、插图等图片放这里，选角色头像时优先列出 | 角色卡片「选择头像」 |`,
    `| ${q(chapterRoot + '/')} | 3 卷 8 章正文；正文 frontmatter 带字数、出场角色、场景、物品、视角与卷大纲入口 | 章节大纲、章节树、写作首页 |`,
    `| ${q(outlineRoot + '/')} | 每卷一个同名子目录，内含一份「大纲.md」，集中记录本卷各章的概要/情节/伏笔/状态；「大纲笔记」子目录放幕布式文字大纲 | 章节大纲「写大纲」、卷头「📄 本卷大纲」、大纲笔记视图 |`,
    `| ${q(sceneRoot + '/')} | 4 个场景，含地图坐标 | 场景面板、地图面板 |`,
    `| ${q(itemRoot + '/')} | 3 件物品 | 物品面板 |`,
    `| ${q(eventRoot + '/')} | 4 个事件，含时间、地点、涉及人物、状态 | 事件面板 |`,
    `| ${q(mapRoot + '/')} | 1 张空白 Excalidraw 地图模板 | 地图面板 |`,
    `| ${q(snowflakeFolder + '/')} | 一句话梗概、一段式梗概、人物小传（旧版雪花手稿，供迁移参考） | 雪花写作 |`,
    `| ${q(p('systemRoot') || '小说/11-系统数据')} | 时间线、伏笔、角色状态、故事节拍、灵感、待办、补全短语、码字统计 | 各自面板 / 写作首页 |`,
    `| ${q(exportRoot + '/')} | 第一卷导出示例 txt | 导出结果 |`,
    `| ${q(snapshotRoot + '/')} | 第 1 章的 2 份历史版本 | 章节树 / 章节大纲卡片 ⏱ 按钮、编辑器右键、「查看当前章节历史版本」命令 |`,
    `| ${q(recycleBinRoot + '/')} | 1 个被删章节（永久保留，可恢复） | 文件树 / 卡片右键「移到回收站」、章节回收站面板 |`,
    '',
    '## 建议的验收顺序',
    '',
    '1. `Ctrl+P` → **打开写作首页**：热力图、今日概览、今日待办、全书规划、章节字数分布都应有数据。',
    '2. `Ctrl+P` → **打开章节树**：卷头显示「N 章 · M 字」；左侧文件管理器里每章、每个卷、正文根目录都有字数标记。',
    '3. 逐个打开**章节大纲 / 大纲笔记 / 伏笔面板 / 时间线 / 故事节拍表 / 角色卡片 / 设定词条 / 事件 / 场景 / 物品 / 雪花写作（四向树）**，确认面板都能打开（大纲笔记可现场新建试 Tab 缩进与块转章）。',
    '4. 打开第 1 章正文，试历史版本与回收站的新入口：章节树 / 章节大纲卡片上 hover 出 **⏱ 历史版本**按钮，点开可看示例的 2 份旧稿、对比并恢复；卡片上**右键 →「移到回收站」**（或在左侧文件树右键章节 →「移到回收站（码字助手）」）可移送章节。',
    '5. `Ctrl+P` → **打开章节回收站**，能看到示例里那 1 个被删章节，试一次恢复；也可用命令 **查看当前章节历史版本** 打开同一弹窗。',
    '6. 试一次**导出全书为单个 txt**，结果落在导出目录；打开导出的 txt 可确认里面只有正文、没有大纲设定。',
    '',
    '> [!tip] 删除章节请注意',
    '> 想让章节进**插件回收站**（可恢复、永久保留），请用上面第 4 步的**右键菜单**入口；',
    '> 直接按系统 Delete 键或 Obsidian 原生「删除」不接管，文件会进**操作系统回收站**，与插件回收站是两回事。',
    '',
    '> [!warning] 系统数据目录里的文件由插件维护，请勿手动改动',
    '> 里面的 `mazi-*` 代码块是结构化数据，请通过对应面板增删改；直接改坏 JSON 会被插件拒绝写入以保护原文。',
    '> 想让左侧文件树不显示它，可在设置页打开「在文件管理器中隐藏系统数据目录」。',
    ''
  ].join('\n')
}

/** 生成整套示例。返回创建 / 跳过 / 章节 / 字数统计。 */
export async function generateExampleContent(
  app: App,
  settings: MaziSettings
): Promise<ExampleGenerateResult> {
  const ctx: WriteCtx = { app, created: 0, skipped: 0 }

  // settings 路径（跟随当前项目配置）
  const p = (key: keyof MaziSettings): string => normalizeVaultPath(String(settings[key] ?? ''))
  const chapterRoot = p('chapterRoot') || '小说/05-正文'
  const outlineRoot = p('outlineRoot') || '小说/01-大纲'
  const characterFolder = p('characterFolder') || '小说/03-角色'
  const dictionaryRoot = p('dictionaryRoot') || '小说/02-设定'
  const eventRoot = p('eventRoot') || '小说/08-事件'
  const sceneRoot = p('sceneRoot') || '小说/06-场景'
  const itemRoot = p('itemRoot') || '小说/07-物品'
  const snowflakeFolder = p('snowflakeFolder') || '小说/10-雪花'
  const mapRoot = p('mapRoot') || '小说/09-地图'
  const recycleBinRoot = p('recycleBinRoot') || '小说/14-回收站'
  const snapshotRoot = p('snapshotRoot') || '小说/13-快照'
  const exportRoot = p('exportRoot') || '小说/12-导出'
  const dailyGoal = settings.dailyGoal > 0 ? settings.dailyGoal : 1000

  const NOW_TS = Date.now()
  const TODAY = new Date()
  TODAY.setHours(0, 0, 0, 0)
  const TODAY_KEY = dkey(TODAY)
  const iso = (daysAgo: number): string => new Date(NOW_TS - daysAgo * 86400000).toISOString()

  // ---------- 章节正文 + 大纲 ----------
  interface ChapterIndex { file: string; rel: string; wc: number; vol: string }
  const chapterIndex: ChapterIndex[] = []
  let totalWords = 0

  for (const vol of VOLUMES) {
    const volPath = `${chapterRoot}/${vol.name}`
    const volOutlineDir = `${outlineRoot}/${vol.name}`
    // 卷级路标链接：指向大纲目录下的本卷大纲，只给正文一个入口，不存任何设定内容
    const volumeLink = `[[${volOutlineDir}/${VOLUME_OUTLINE_FILENAME.replace(/\.md$/i, '')}]]`
    // 每卷唯一一份「大纲.md」，把本卷所有章节的设定连续记录在一起
    const volumeOutline = [buildVolumeHeader(vol.name)]
    for (const ch of vol.chapters) {
      volumeOutline.push(
        `## [[${ch.file}]]`,
        ...buildSectionBody({
          summary: ch.summary,
          plot: ch.plot.map((x) => '- ' + x).join('\n'),
          foreshadow: ch.foreshadow.map((x) => '- ' + x).join('\n'),
          status: ch.status
        }),
        ''
      )
    }
    await write(
      ctx,
      `${volOutlineDir}/${VOLUME_OUTLINE_FILENAME}`,
      volumeOutline.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
    )

    for (const ch of vol.chapters) {
      const rel = `${volPath}/${ch.file}.md`
      const rawBody = bodyText(ch.title, ch.paras)
      // 字数按纯正文计算（正文里已不含任何设定内容）
      const wc = countWords(rawBody)
      await write(ctx, rel, fm([
        `章节: "${ch.title}"`,
        `字数: ${wc}`,
        `出场角色: ${yamlArr(ch.characters)}`,
        `涉及场景: ${yamlArr(ch.scenes)}`,
        `涉及物品: ${yamlArr(ch.items)}`,
        `视角: "${ch.pov}"`,
        `${OUTLINE_LINK_FIELD}: "${volumeLink}"`
      ]) + rawBody)
      totalWords += wc
      chapterIndex.push({ file: ch.file, rel, wc, vol: vol.name })
    }
  }

  // ---------- 角色卡 ----------
  for (const c of CHARACTERS) {
    const lines = [
      'mazi-type: character',
      `name: "${c.name}"`,
      `gender: "${c.gender}"`,
      `age: "${c.age}"`,
      `role: "${c.role}"`,
      `tags: ${yamlArr(c.tags)}`,
      'avatar: ""',
      `color: "${c.color}"`,
      `summary: "${c.summary}"`,
      `aliases: ${yamlArr(c.aliases)}`,
      `want: "${c.want}"`,
      `need: "${c.need}"`,
      'relations:'
    ]
    for (const r of c.relations) {
      lines.push(`  - target: "${r.target}"`)
      lines.push(`    type: "${r.type}"`)
      if (r.note) lines.push(`    note: "${r.note}"`)
    }
    await write(ctx, `${characterFolder}/${c.name}.md`, fm(lines) + `## 生平\n\n${c.bio}\n`)
  }

  // ---------- 设定词条 ----------
  for (const d of DICT) {
    await write(ctx, `${dictionaryRoot}/${d.name}.md`, fm([
      'mazi-type: dictionary',
      `name: "${d.name}"`,
      `category: "${d.category}"`,
      `tags: ${yamlArr(d.tags)}`,
      `parent: "${d.parent}"`,
      `relatedCharacters: ${yamlArr(d.relatedCharacters)}`,
      `aliases: ${yamlArr(d.aliases)}`
    ]) + `## 描述\n\n${d.desc}\n`)
  }

  // ---------- 事件 ----------
  for (const e of EVENTS) {
    await write(ctx, `${eventRoot}/${e.name}.md`, fm([
      'mazi-type: event',
      `name: "${e.name}"`,
      `date: "${e.date}"`,
      `order: ${e.order}`,
      `status: "${e.status}"`,
      `location: "${e.location}"`,
      `involved: ${yamlArr(e.involved)}`,
      `tags: ${yamlArr(e.tags)}`
    ]) + `## 详情\n\n${e.detail}\n`)
  }

  // ---------- 场景 / 物品 ----------
  for (const s of SCENES) {
    await write(ctx, `${sceneRoot}/${s.name}.md`, fm([
      'mazi-type: scene',
      `name: "${s.name}"`,
      `category: "${s.category}"`,
      `timeOfDay: "${s.timeOfDay}"`,
      `environment: "${s.environment}"`,
      `atmosphere: "${s.atmosphere}"`,
      `relatedCharacters: ${yamlArr(s.relatedCharacters)}`,
      `relatedChapters: ${yamlArr(s.relatedChapters)}`,
      `map: "${s.map}"`,
      `summary: "${s.desc}"`,
      'aliases: []'
    ]) + `## 描述\n\n${s.desc}\n`)
  }
  for (const it of ITEMS) {
    await write(ctx, `${itemRoot}/${it.name}.md`, fm([
      'mazi-type: item',
      `name: "${it.name}"`,
      `category: "${it.category}"`,
      `owner: "${it.owner}"`,
      `appearance: "${it.appearance}"`,
      `ability: "${it.ability}"`,
      `relatedCharacters: ${yamlArr(it.relatedCharacters)}`,
      `summary: "${it.desc}"`,
      'aliases: []',
      'avatar: ""'
    ]) + `## 描述\n\n${it.desc}\n`)
  }

  // ---------- 雪花手稿 + 画布 ----------
  const manuscriptPaths: string[] = []
  for (const m of MANUSCRIPTS) {
    const rel = `${snowflakeFolder}/${m.name}.md`
    await write(ctx, rel, `# ${m.name.replace(/^\d+-/, '')}\n\n${m.text}\n`)
    manuscriptPaths.push(rel)
  }
  const snowNodes = manuscriptPaths.map((path, i) => ({
    id: 'sf-' + (i + 1), filePath: path, x: i * 300, y: i * 60,
    parentId: i === 0 ? null : 'sf-' + i
  }))
  await write(ctx, p('snowflakeFile') || `${p('systemRoot') || '小说/_系统数据'}/雪花.md`,
    '# 雪花写作\n\n> 节点结构由插件维护，手稿正文在同目录的 Markdown 笔记里。\n\n' + block('mazi-snowflake', snowNodes))
  await write(ctx, p('snowflakeCanvasFile') || `${p('systemRoot') || '小说/_系统数据'}/雪花.canvas`, J({
    nodes: snowNodes.map((n) => ({ id: n.id, type: 'file', file: n.filePath, x: n.x, y: n.y, width: 240, height: 180 })),
    edges: snowNodes.filter((n) => n.parentId).map((n) => ({
      id: 'edge-' + n.parentId + '-' + n.id, fromNode: n.parentId, fromSide: 'right', toNode: n.id, toSide: 'left'
    }))
  }) + '\n')

  // ---------- 系统数据：时间线 / 伏笔 / 角色状态 ----------
  await write(ctx, p('timelineFile') || `${p('systemRoot') || '小说/_系统数据'}/时间线.md`,
    '# 时间线\n\n> 数据由「时间线面板」维护，示例为虚构作品《青岚记》。\n\n' + block('mazi-timeline', [
      { id: 'tl-main', title: '主线 · 青岚旧案', nodes: [
        { id: 'tl-m1', title: '府库失火', desc: '二十年前，灯籍中一页被墨涂去，案卷匆匆结案。' },
        { id: 'tl-m2', title: '雨夜送灯', desc: '铜灯被送回旧灯铺，灯底刻着半个「沈」字。' },
        { id: 'tl-m3', title: '残信现身', desc: '灯座夹层里的半页纸，笔迹与案卷批注一致。' },
        { id: 'tl-m4', title: '顾家旧宅', desc: '顾长风承认写信号者姓沈，交出私扣的抄页。' }
      ] },
      { id: 'tl-side', title: '支线 · 灯铺日常', nodes: [
        { id: 'tl-s1', title: '阿槿入铺', desc: '三年前被送到灯铺学手艺，从不提家里。' },
        { id: 'tl-s2', title: '西桥断塌', desc: '渡口改道，阿槿一夜未归。' },
        { id: 'tl-s3', title: '夜船归舟', desc: '阿槿带回灯籍残页，说出父亲也在册上。' }
      ] }
    ]))

  const at = (i: number): ChapterIndex => chapterIndex[i]
  await write(ctx, p('foreshadowingFile') || `${p('systemRoot') || '小说/_系统数据'}/伏笔.md`,
    '# 伏笔\n\n> 数据由「伏笔面板」维护；状态 pending = 待回收，resolved = 已回收。\n\n' + block('mazi-foreshadowing', [
      { id: 'fs-1', content: '灯底朝上，刻着半个字', note: '与沈父的名字对上', chapter: at(0).file, chapterPath: at(0).rel, createdAt: iso(60), status: 'pending', resolvedChapter: '', resolvedChapterPath: '', resolvedAt: '' },
      { id: 'fs-2', content: '末尾落款被水洇成一团淡墨', note: '第五章由顾长风点破笔迹', chapter: at(1).file, chapterPath: at(1).rel, createdAt: iso(55), status: 'resolved', resolvedChapter: at(4).file, resolvedChapterPath: at(4).rel, resolvedAt: iso(9) },
      { id: 'fs-3', content: '一截青色衣角', note: '谢无咎在戏台边送来同色青绸', chapter: at(0).file, chapterPath: at(0).rel, createdAt: iso(60), status: 'resolved', resolvedChapter: at(3).file, resolvedChapterPath: at(3).rel, resolvedAt: iso(12) },
      { id: 'fs-4', content: '学徒的围裙叠得整整齐齐，人却一夜没回', note: '归舟一章交代去向', chapter: at(3).file, chapterPath: at(3).rel, createdAt: iso(20), status: 'pending', resolvedChapter: '', resolvedChapterPath: '', resolvedAt: '' },
      { id: 'fs-5', content: '戏台中央空出一盏位子，红纸写「留」', note: '春灯会终局回收', chapter: at(7).file, chapterPath: at(7).rel, createdAt: iso(4), status: 'pending', resolvedChapter: '', resolvedChapterPath: '', resolvedAt: '' }
    ]))
  await write(ctx, p('characterStateFile') || `${p('systemRoot') || '小说/_系统数据'}/角色状态.md`,
    '# 角色状态时间线\n\n> 数据由「角色状态时间线」面板维护。\n\n' + block('mazi-character-state', [
      { id: 'cs-1', character: '沈砚', chapter: '第一卷 · 第1章', chapterOrder: 1, type: '心理', value: '守着铺子，不愿多问', note: '雨夜之后开始动摇', createdAt: iso(60) },
      { id: 'cs-2', character: '沈砚', chapter: '第一卷 · 第3章', chapterOrder: 2, type: '关系', value: '与林晚照定下分工', note: '你查灯，我查人', createdAt: iso(45) },
      { id: 'cs-3', character: '林晚照', chapter: '第一卷 · 第3章', chapterOrder: 1, type: '物品', value: '随身旧牌', note: '能开顾家旧宅的门', createdAt: iso(45) },
      { id: 'cs-4', character: '顾长风', chapter: '第二卷 · 第5章', chapterOrder: 1, type: '心理', value: '终于交出抄页', note: '压了二十年', createdAt: iso(9) },
      { id: 'cs-5', character: '阿槿', chapter: '第三卷 · 第7章', chapterOrder: 1, type: '位置', value: '下游纸坊 → 归舟', note: '带回灯籍残页', createdAt: iso(3) },
      { id: 'cs-6', character: '谢无咎', chapter: '第二卷 · 第6章', chapterOrder: 1, type: '关系', value: '与沈砚正面对峙', note: '留下「春灯会见」', createdAt: iso(7) }
    ]))

  // ---------- 系统数据：待办 / 灵感 / 节拍 / 补全 ----------
  await write(ctx, p('todoFile') || `${p('systemRoot') || '小说/_系统数据'}/今日待办.md`, '# 今日待办\n\n' + block('mazi-todos', { items: [
    { id: 'todo-demo-1', text: '把《故人姓沈》补完，控制在 900 字左右', done: false, date: TODAY_KEY, createdAt: NOW_TS - 3600000, doneAt: null },
    { id: 'todo-demo-2', text: '核对顾长风案卷抄页与残页的断口描写', done: true, date: TODAY_KEY, createdAt: NOW_TS - 7200000, doneAt: NOW_TS - 1800000 },
    { id: 'todo-demo-3', text: '给「春灯会那盏不点的灯」补一条回收计划', done: false, date: TODAY_KEY, createdAt: NOW_TS - 1800000, doneAt: null },
    { id: 'todo-demo-4', text: '导出第一卷，检查章节标题与首行缩进', done: false, date: TODAY_KEY, createdAt: NOW_TS - 600000, doneAt: null }
  ] }))
  await write(ctx, p('inspirationFile') || `${p('systemRoot') || '小说/_系统数据'}/灵感速记.md`, '# 灵感速记\n\n' + block('mazi-inspirations', [
    { id: 'ins-demo-1', content: '灯座中空不是省油，是留着放东西的——这个设定可以贯穿全书。', tags: ['设定'], createdAt: NOW_TS - 86400000 * 12, pinned: true },
    { id: 'ins-demo-2', content: '「灯不必点，人自会来」让反派也说一遍，效果会比只让主角读到更好。', tags: ['台词'], createdAt: NOW_TS - 86400000 * 8, pinned: false },
    { id: 'ins-demo-3', content: '阿槿每初一十五消失，回来袖口带河泥：可以对应纸坊每月浸纸的日子。', tags: ['伏笔'], createdAt: NOW_TS - 86400000 * 5, pinned: false },
    { id: 'ins-demo-4', content: '春灯会台中央那盏不点的灯，最后谁来点，就是全书的答案。', tags: ['终局'], createdAt: NOW_TS - 86400000 * 2, pinned: true }
  ]))
  const beats: [string, string, string, number][] = [
    ['opening', '开场画面', '旧灯铺傍晚，两盏铜灯与一个话不多的年轻灯匠。', 0],
    ['theme', '主题陈述', '顾长风：「灯不亮不要紧，怕的是没人记得它为什么亮。」', 4],
    ['setup', '铺垫', '铺子清冷，阿槿沉默，渡口盟约只剩半句在老人嘴里。', 1],
    ['catalyst', '催化剂', '雨夜来客送回铜灯，灯底半个「沈」字。', 0],
    ['debate', '争执', '查还是不查：沈砚怕把铺子也赔进去。', 1],
    ['break-into-2', '进入第二幕', '渡口之约：你查灯，我查人。', 2],
    ['b-story', 'B 故事', '林晚照与顾长风的旧交，映出「替人把话说完」这个主题。', 4],
    ['fun-games', '趣味与游戏', '拆灯、验纸、对断口，两个人第一次像在并肩做事。', 1],
    ['midpoint', '中点', '顾家旧宅：写信号的人姓沈，父亲是被划掉的，不是失踪。', 4],
    ['bad-guys', '敌人逼近', '西桥断塌、谢无咎夜访，暗格里的东西已先被人取走。', 3],
    ['all-is-lost', '一切尽失', '铜灯被索、阿槿不见、抄页只剩孤证。', 5],
    ['dark-night', '灵魂黑夜', '沈砚独自守着没点芯的灯，承认自己一直不敢问。', 6],
    ['break-into-3', '进入第三幕', '归舟：阿槿带回残页，众人把线索并到一处。', 6],
    ['finale', '终场', '春灯会，戏台中央那盏不点的灯，终于有人来点。', 7]
  ]
  await write(ctx, p('beatSheetFile') || `${p('systemRoot') || '小说/_系统数据'}/故事节拍.md`,
    '# 故事节拍\n\n> 基于 Blake Snyder 的 Beat Sheet，每个节拍标记到具体章节。\n\n' + block('mazi-beats',
      beats.map((b) => ({
        id: b[0], description: b[2], chapterPath: at(b[3]).rel,
        chapterName: at(b[3]).file, notes: '示例：' + b[1]
      }))))
  await write(ctx, p('snippetFile') || `${p('systemRoot') || '小说/_系统数据'}/补全短语.md`,
    fm(['mazi-type: snippet']) + '# 常用语补全\n\n在正文里选中文字，右键「加入补全」，内容就会出现在这里。\n正文输入前两个字时，会自动出现在补全候选里。\n\n## 常用语\n\n' +
    ['雨是傍晚落下来的', '灯芯烧到天亮', '像谁在很远的地方叩门', '雾把声音压得很低', '说话总留半句', '灯又不会跑', '风从河上来', '把话说完'].map((s) => '- ' + s).join('\n') + '\n')

  // ---------- 码字统计（热力图 / 今日概览）----------
  const DAYS = 371
  const startDate = new Date(TODAY)
  startDate.setDate(startDate.getDate() - (DAYS - 1))
  const activeIdx: number[] = []
  for (let i = 0; i < DAYS; i++) {
    if ((i % 7 !== 0 && i % 9 !== 4) || i >= DAYS - 6) activeIdx.push(i)
  }
  const TODAY_DELTA = Math.min(320, Math.max(60, Math.round(totalWords * 0.06)))
  const pool = Math.max(0, totalWords - TODAY_DELTA)
  const weights = activeIdx.map((idx, k) => (k === activeIdx.length - 1 ? 0 : 1 + ((idx * 37) % 11)))
  const wsum = weights.reduce((a, b) => a + b, 0)
  const deltas = new Array<number>(DAYS).fill(0)
  let allocated = 0
  for (let k = 0; k < activeIdx.length - 1; k++) {
    const v = Math.floor(pool * weights[k] / wsum)
    deltas[activeIdx[k]] = v
    allocated += v
  }
  deltas[DAYS - 1] = TODAY_DELTA
  allocated += TODAY_DELTA
  const lastNonToday = activeIdx.filter((i) => i !== DAYS - 1).pop()
  if (lastNonToday !== undefined) deltas[lastNonToday] += totalWords - allocated
  const daily: Record<string, number> = {}
  let running = 0
  for (let i = 0; i < DAYS; i++) {
    running += deltas[i]
    const d = new Date(startDate)
    d.setDate(d.getDate() + i)
    daily[dkey(d)] = running
  }
  await write(ctx, p('writingStatsFile') || `${p('systemRoot') || '小说/_系统数据'}/码字统计.md`,
    '# 码字统计\n\n> 每日累计总字数，由插件在保存章节时自动记录；示例数据仅供演示热力图与今日概览。\n\n' +
    block('mazi-writing-stats', { daily, goal: dailyGoal }))

  // ---------- 地图 / 导出 / 回收站 / 快照 ----------
  const mapJson = {
    type: 'excalidraw', version: 2, source: 'https://excalidraw.com', elements: [],
    appState: {
      gridSize: null, viewBackgroundColor: '#ffffff', currentItemStrokeColor: '#1e1e1e',
      currentItemBackgroundColor: 'transparent', currentItemFillStyle: 'hachure',
      currentItemStrokeWidth: 2, currentItemStrokeStyle: 'solid', currentItemRoughness: 1,
      currentItemOpacity: 100, currentItemFontFamily: 1, currentItemFontSize: 20,
      currentItemTextAlign: 'left', currentItemStartArrowhead: null, currentItemEndArrowhead: 'arrow',
      scrollX: 0, scrollY: 0, zoom: { value: 1 }, theme: 'light'
    }, files: {}
  }
  await write(ctx, `${mapRoot}/青岚镇.excalidraw.md`, fm([
    'excalidraw-plugin: parsed',
    'mazi-type: map',
    'mazi-map-name: "青岚镇"',
    'mazi-map-type: city',
    'mazi-parent: ""',
    'mazi-created-at: ' + NOW_TS
  ]) + '# Text Elements\n\n_该地图由码字助手创建，用 Excalidraw 打开后可以手绘。_\n\n' +
    '%%\n' + JSON.stringify(mapJson) + '\n%%\n')

  const vol1 = VOLUMES[0]
  const exportLines = ['《' + vol1.name + '》', '']
  vol1.chapters.forEach((c, i) => {
    exportLines.push('第 ' + (i + 1) + ' 章 ' + c.title, '')
    c.paras.forEach((para) => exportLines.push('　　' + para, ''))
  })
  await write(ctx, `${exportRoot}/${vol1.name}.txt`, exportLines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n')

  // 回收站 / 快照的文件名用固定时间戳，保证二次初始化（未 reset 时）路径不变、幂等跳过。
  const FIXED_TS = 1770000000000
  await write(ctx, `${recycleBinRoot}/${vol1.name}/009-被删去的开场__del_${FIXED_TS - 3600000}.md`,
    '# 被删去的开场\n\n　　最初的版本从春灯会写起，后来改成了雨夜。这一版留在回收站，仅供演示「打开章节回收站」的恢复功能。\n')

  const shortHash = (input: string): string => {
    let h = 2166136261
    for (let i = 0; i < input.length; i++) { h ^= input.charCodeAt(i); h = Math.imul(h, 16777619) }
    return (h >>> 0).toString(36).padStart(7, '0')
  }
  const encode = (fp: string): string =>
    fp.replace(/\.md$/i, '').replace(/[\\/]/g, '__').slice(0, 80) + '__' + shortHash(fp)
  const snapTarget = chapterIndex[0].rel
  const snapDir = `${snapshotRoot}/${encode(snapTarget)}`
  const earlyVersion = '# 雨夜来客\n\n　　雨是傍晚落下来的。沈砚把最后一盏灯挂好，门外有人收伞。\n'
  await write(ctx, `${snapDir}/${FIXED_TS - 86400000 * 5}.md`, earlyVersion)
  await write(ctx, `${snapDir}/${FIXED_TS - 86400000 * 2}.md`, earlyVersion + '\n　　来客把油布包搁在柜上，说：「这盏灯，该还了。」\n')



  return {
    created: ctx.created,
    skipped: ctx.skipped,
    chapters: chapterIndex.length,
    words: totalWords
  }
}
