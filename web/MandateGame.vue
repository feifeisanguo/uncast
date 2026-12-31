<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue';
import { useMandate } from './composables/useMandate.ts';
import type { ResponseChoice } from './mandate.ts';
import { reliefRoleLabel } from './roles.ts';
import WorldShell from './WorldShell.vue';

const emit = defineEmits<{ menu: [] }>();
const { view, draft, busy, expired, error, writable, choose, refresh, confirm } = useMandate();
const choices = {
  obey: { label: '奉令', hint: '接掌守军，查看本队军情。', outcome: '已奉令。你可以查看这支守军，不能据此调动巨鹿城库。' },
  petition: { label: '请命', hint: '暂缓执行，提请评定，不扣态度。', outcome: '请命已送评定，原令暂缓。尚无裁决，你还没有接掌守军。' },
  refuse: { label: '抗命', hint: '明确拒行，可能损及态度和功绩。', outcome: '已明确拒行。抗命已记录，未接掌守军。本局不结算月末追责。' },
} satisfies Record<ResponseChoice, { label: string; hint: string; outcome: string }>;
const date = computed(() => expired.value ? '原局失效' : error.value ? '待核对' : !view.value ? '读取中' :
  view.value.status === 'frozen' ? '结算暂停' : `184年二月 · 第二周${view.value.result ? '末' : ''}`);
const dialog = useTemplateRef<HTMLDialogElement>('dialog');
const feedback = useTemplateRef<HTMLElement>('feedback');
const action = ref<'new' | 'restart' | 'answer'>('answer');
function review(event: MouseEvent, choice?: ResponseChoice) {
  if (busy.value || error.value || dialog.value?.open) return;
  if (choice) {
    if (!writable.value) return;
    choose(choice);
    if (draft.value?.choice !== choice) return;
    action.value = 'answer';
  } else if (expired.value) action.value = 'new';
  else if (view.value?.result) action.value = 'restart';
  else return;
  (event.currentTarget as HTMLButtonElement).focus();
  dialog.value?.showModal();
}
async function commit() {
  if (!dialog.value?.open || busy.value) return;
  dialog.value.close();
  await confirm();
  await nextTick();
  feedback.value?.focus();
}
onMounted(() => { void refresh(); });
</script>

<template>
  <WorldShell title="巨鹿来令" edition="人物短局" :date="date" :role="view && reliefRoleLabel(view.identity.role)">
    <template #actions>
      <button class="menu-return" data-action="menu" :disabled="busy" @click="emit('menu')">返回主菜单</button>
    </template>
    <main class="mandate" aria-label="黄巾之乱 · 人物短局">
      <article class="letter">
        <div v-if="view" class="manuscript">
          <header><span>黄巾之乱　／　教学演义</span><span class="stamp">军令</span></header>
          <div class="byline">第一周末收到 · {{ view.order.issuer }} 传令</div>
          <h2>命{{ view.identity.name }}接掌<br>{{ view.order.target }}守军</h2>
          <p>此令只授军务，不授城政。请于本周作答。</p>
          <div class="signature"><span>受令部将</span><strong>{{ view.identity.name }}</strong></div>
          <dl>
            <div><dt>传授特技</dt><dd>{{ view.identity.specialty }}</dd></div>
            <div><dt>理想威名</dt><dd>{{ view.identity.aspiration }}</dd></div>
          </dl>
        </div>
        <p class="caption">人物取自剧本名册，军令与驻防为教学假设。仅演示一次答令。</p>
      </article>
      <aside aria-label="本席答令">
        <section ref="feedback" tabindex="-1" role="status" aria-live="polite" class="decision">
          <template v-if="busy"><h2>正在核对军令…</h2></template>
          <template v-else-if="error">
            <h2>原局待核对</h2><p>{{ error }}</p>
            <button data-action="check-mandate" @click="refresh()">核对军令</button>
          </template>
          <template v-else-if="expired">
            <h2>原短局已失效</h2><p>无法核对旧局。不会替你重发答复。</p>
            <button aria-haspopup="dialog" data-action="new-mandate" @click="review($event)">另开短局</button>
          </template>
          <template v-else-if="view?.status === 'frozen'">
            <h2>答复已锁，结果待核</h2><p>本局结算暂停，不能改答或重开。</p>
          </template>
          <template v-else-if="view?.result">
            <div class="kicker">第二周 · 正式记录</div>
            <h2>{{ choices[view.result.choice].label }}</h2>
            <p>{{ choices[view.result.choice].outcome }}</p>
            <p v-if="view.result.troops !== null" class="strength">巨鹿守军 · 在列 <strong>{{ view.result.troops }}</strong> 人</p>
            <p class="record">答复受理后，本周剩余操作 {{ view.result.remaining }} 次。</p>
            <button data-action="restart-mandate" aria-haspopup="dialog" @click="review($event)">另开短局，换个选择</button>
          </template>
          <template v-else-if="writable && view">
            <div class="kicker">当前要事 · 待你亲答</div>
            <h2>如何答复张角？</h2>
            <p class="record">任选其一，核对后送交。每项耗本周操作一次。</p>
            <button v-for="key in view.actions" :key="key" :data-answer="key" aria-haspopup="dialog" class="response" @click="review($event,key)">
              <strong>{{ choices[key].label }}</strong><span>{{ choices[key].hint }}</span>
            </button>
          </template>
        </section>
      </aside>
    </main>
    <dialog ref="dialog" aria-labelledby="mandate-check">
      <h2 id="mandate-check">{{ action === 'answer' ? '核对答复' : '另开人物短局？' }}</h2>
      <template v-if="action === 'answer' && draft">
        <h3>刘辟 · {{ choices[draft.choice].label }}</h3>
        <p>{{ choices[draft.choice].hint }}</p>
        <p>送交将锁定答复并结算第二周，不能改选。</p>
      </template>
      <p v-else>从收到军令时重新开始，不保留原短局的结果。不影响「孤城待援」。</p>
      <div class="actions">
        <button autofocus data-action="cancel-mandate" @click="dialog?.close()">返回</button>
        <button class="primary" data-action="confirm-mandate" @click="commit">{{ action === 'answer' ? '确认答复' : '确认新开' }}</button>
      </div>
    </dialog>
  </WorldShell>
</template>

<style scoped>
.mandate { grid-template-columns: minmax(0, 1.4fr) minmax(340px, 1fr); margin-block: 8px; }
.letter { display: flex; flex-direction: column; justify-content: center; padding: clamp(18px, 4vw, 80px); color: var(--ink); background: linear-gradient(110deg, #efe1bdf5 32%, #f9eccfbd), url('/landscape.svg') center/cover; outline: 4px double #946f43; outline-offset: -10px; }
.manuscript { width: min(100%, 630px); margin: auto; }
.letter header, .signature { display: flex; align-items: center; justify-content: space-between; color: #62472f; letter-spacing: .12em; }
.letter header { padding-bottom: 12px; border-bottom: 1px solid #977d53; }
.stamp { color: #8a3022; font: bold 22px var(--brush); padding: 5px; border: 4px double currentColor; transform: rotate(-4deg); }
.byline, .caption { font-size: 14px; color: #59422c; margin-top: 24px; }
.letter h2 { margin: 12px 0; font-size: clamp(36px, 4.4vw, 76px); }
.signature { justify-content: flex-start; gap: 16px; margin-top: 32px; border-top: 1px solid #977d53; padding-top: 16px; }
.signature strong { font: bold 32px var(--brush); }
.letter dl { display: flex; flex-wrap: wrap; gap: 8px 32px; }
.letter dl div { display: flex; gap: 12px; align-items: baseline; }
.letter dd { font: bold 19px var(--brush); }
.decision { margin-block: auto; padding: clamp(16px, 3vw, 52px); display: grid; gap: 16px; }
.decision h2 { font-size: clamp(24px, 2.3vw, 38px); color: var(--paper); }
.strength { border-block: 1px solid var(--rule); padding: 8px 0; }
.strength strong { font: bold 30px var(--brush); color: #f2d399; }
.response { display: grid; text-align: left; grid-template-columns: auto 1fr; gap: 16px; align-items: center; padding: 16px; border-color: var(--rule); }
.response strong { font: bold 21px var(--brush); color: #f2d399; }
.response:hover { border-color: var(--bronze); }
@media(max-width:820px){
  .mandate aside { display: flex; }
  .letter { padding: 24px; }
  .letter h2 br { display: none; }
  .letter h2 { font-size: 29px; }
  .signature, .byline, .caption { margin-top: 12px; }
  .decision { gap: 12px; padding: 14px; }
  .response { padding: 12px; }
}
</style>
