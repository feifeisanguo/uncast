<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { CampaignUI } from './useCampaign.ts';
const { ui, local } = defineProps<{ ui: CampaignUI; local: boolean }>();
const emit = defineEmits<{ importSave: [] }>();
const { atlas, table, busy, peeked, uncertain, careers } = ui;
const modes = { solo: '单机开局', host: '创建房间', join: '加入房间' };
const mode = ref<keyof typeof modes>('solo');
const code = ref('');
const name = ref('玩家');
const seat = ref('');
const historical = ref(true);
const personal = ref(false);
const query = ref('');
const person = ref('');
const available = computed(() => mode.value === 'solo' && historical.value);
const matches = computed(() => careers.value?.filter(c => [c.name, c.role, c.city].some(s => s.includes(query.value.trim()))) ?? []);
const selected = computed(() => matches.value.find(c => c.seat === person.value));
const opening = computed(() => personal.value ? selected.value?.seat ?? '' : seat.value);
watch(available, () => { personal.value = false; });
watch(personal, enabled => {
  query.value = '';
  person.value = '';
  if (enabled) void ui.loadCareers();
});
watch(query, () => { person.value = ''; });
const occupied = computed(() => mode.value !== 'join' ? [] : peeked.value?.code === code.value.trim() ? peeked.value.seats : undefined);
const choices = computed(() => atlas.value?.factions.filter(f => f.playable !== false) ?? []);
watch([choices, occupied], () => {
  if (!occupied.value || occupied.value.includes(seat.value) || !choices.value.some(f => f.id === seat.value)) {
    seat.value = occupied.value ? choices.value.find(f => !occupied.value?.includes(f.id))?.id ?? '' : '';
  }
}, { immediate:true });
const capital = (id:string) => atlas.value?.cities.find(c => c.id === id)?.name ?? id;
</script>

<template>
  <div class="pavilion">
    <div class="preface">
      <small>{{ atlas?.year }} 年 · {{ atlas?.month }} 月</small>
      <h2>山河六十城</h2>
      <p>一纸军令，牵动天下。</p>
    </div>
    <section v-if="table" class="hall">
      <small>{{table.historical?'历史长局 · 三十年':'原版短局 · 三年'}}</small>
      <h2>诸侯会盟 · {{ table.host ? '房主' : '已入席' }}</h2>
      <p>将完整房间码交给同一服务器的玩家。点击可全选复制。</p>
      <textarea aria-label="房间码" rows="2" readonly :value="table.code" @focus="($event.target as HTMLTextAreaElement).select()" @click="($event.target as HTMLTextAreaElement).select()"/>
      <p v-for="p in table.players" :key="p.seat"><strong>{{ atlas?.factions.find(f => f.id === p.seat)?.name }}</strong>　{{ p.name }} {{ p.seat === table.seat ? '（我）' : '' }}</p>
      <button v-if="table.host" class="primary" :disabled="busy || uncertain" @click="ui.start()">开始战局</button>
      <p v-else role="status">等待房主开局 · 自动同步中</p>
    </section>
    <section v-else-if="atlas" class="hall">
      <div class="modes"><button v-for="(label,key) in modes" :key="key" :aria-pressed="mode === key" :disabled="busy" @click="mode = key">{{ label }}</button></div>
      <template v-if="local && mode === 'solo' && !ui.binding.value?.multiplayer">
        <small>重启服务前请导出。存档包含完整私人世界，请勿分享；导入按文件恢复剧本和席位。</small>
        <div class="modes">
          <button v-if="ui.binding.value" :disabled="!ui.canExport.value" @click="ui.transfer()">导出存档</button>
          <button :disabled="busy || uncertain" @click="emit('importSave')">导入存档</button>
        </div>
      </template>
      <label v-if="mode!=='join'">剧本规则
        <select v-model="historical" :disabled="busy" aria-label="剧本规则">
          <option :value="true">历史长局 · 三十年（试验）</option>
          <option :value="false">原版短局 · 三年</option>
        </select>
      </label>
      <small v-if="mode!=='join' && historical">按年登场与交接 · 六条工艺链 · 地域军备。连续两月法理占六成仍可提前胜出。</small>
      <label>称呼　<input v-model="name" maxlength="20" placeholder="1 至 20 字" :disabled="busy"/></label>
      <div v-if="mode === 'join'" class="invitation">
        <textarea v-model.trim="code" rows="2" autocapitalize="off" spellcheck="false" placeholder="粘贴完整房间码" aria-label="房间码" :disabled="busy"/>
        <button :disabled="!code.trim() || busy" @click="ui.peek(code)">查询席位</button>
      </div>
      <div v-if="available" class="modes" role="group" aria-label="开局身份">
        <button :aria-pressed="!personal" :disabled="busy" @click="personal=false">主公</button>
        <button :aria-pressed="personal" :disabled="busy" @click="personal=true">人物</button>
      </div>
      <template v-if="personal">
        <input v-model="query" type="search" aria-label="搜索人物" placeholder="搜索姓名、身份或城市" :disabled="busy"/>
        <small v-if="busy && !careers" role="status">正在读取开局人物…</small>
        <button v-else-if="!careers" @click="ui.loadCareers()">重试读取人物</button>
        <small v-else-if="!matches.length" role="status">未找到符合条件的开局人物。</small>
        <select v-else v-model="person" aria-label="选择人物" :disabled="busy">
          <option value="" disabled>请选择人物（{{ matches.length }} 人）</option>
          <option v-for="c in matches" :key="c.seat" :value="c.seat">{{ c.name }} · {{ c.role }} · {{ c.city }}</option>
        </select>
        <small v-if="selected">{{ selected.name }} · 身份：{{ selected.role }} · 驻地：{{ selected.city }}</small>
      </template>
      <h3 v-else>选择势力 <small v-if="!occupied">· 先查询房间</small><small v-else-if="mode === 'join'">· 已占 {{ occupied.length }} 席</small></h3>
      <div v-if="!personal" class="banners">
        <button v-for="f in choices" :key="f.id" :disabled="busy || !occupied || occupied.includes(f.id)" :aria-pressed="seat === f.id" :style="{ borderLeftColor:f.color }" @click="seat=f.id">
          <strong>{{ f.name }} {{ occupied?.includes(f.id) ? '· 已占' : seat === f.id ? '✓' : '' }}</strong>
          <span>{{ f.leader }} · {{ capital(f.capital) }}</span><small>{{ f.brief }}</small>
        </button>
      </div>
      <button class="primary" :disabled="busy || uncertain || !opening || !occupied || !name.trim() || name.trim().length > 20" @click="ui.enter(mode,opening,name,code,historical)">{{ busy ? '正在同步…' : modes[mode] }}</button>
      <small>新开或加入将切换本浏览器的恢复席位。已有战局？</small>
      <button :disabled="busy" @click="ui.restore()">恢复本浏览器旧局</button>
    </section>
    <p v-else class="hall">{{ busy ? '正在读取剧本…' : '剧本暂不可用，请重试恢复。' }}</p>
  </div>
</template>

<style scoped>
.pavilion { flex:1; display:grid; grid-template-columns:minmax(260px,1fr) minmax(480px,1.35fr); border:1px solid var(--bronze); background:#192c29; }
.preface { background:linear-gradient(#f7ecd97d,#f3e4c076),url('/landscape.svg') 45% center/cover; color:#253c38; padding:clamp(20px,5vw,90px); display:flex; flex-direction:column; justify-content:center; }
.preface h2 { color:#212f2c; font-size:clamp(36px,5vw,80px); margin:12px 0; }
.preface small { color:#773528; letter-spacing:.2em; }
.hall { display:flex; flex-direction:column; gap:16px; padding:clamp(18px,3vw,54px); min-width:0; justify-content:center; overflow-wrap:anywhere; }
.hall textarea { width:100%; word-break:break-all; resize:vertical; user-select:text; font-family:monospace; font-size:17px; }
.modes,.invitation { display:flex; gap:6px; }
.invitation button { flex:none; }
.modes button { flex:1; padding-inline:3px; }
.banners { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr)); gap:8px; }
.banners button { text-align:left; border-left-width:6px; padding:10px; }
.banners span,.banners small { display:block; }
@media(max-width:820px){ .pavilion { grid-template-columns:100%; } .preface { padding:15px 20px; } .preface h2 { margin:2px 0; } }
</style>
