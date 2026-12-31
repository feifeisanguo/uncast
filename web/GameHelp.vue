<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>('dialog');
let notifyClose = false;

function hide(): void {
  notifyClose = false;
  dialog.value?.close();
}

function syncOpen(): void {
  const el = dialog.value;
  if (!el) return;
  if (!props.open) {
    hide();
  } else if (!el.open) {
    notifyClose = true;
    el.showModal();
  }
}

function onClose(): void {
  // 原生 close 异步送达；忽略父层收起、已重开和已通知的事件。
  if (!notifyClose || !props.open || dialog.value?.open) return;
  notifyClose = false;
  emit('close');
}

onMounted(syncOpen);
watch(() => props.open, syncOpen);
onBeforeUnmount(hide);
</script>

<template>
  <dialog ref="dialog" class="game-help" aria-labelledby="game-help-title"
    @close="onClose" @keydown.stop @keyup.stop>
    <header>
      <h2 id="game-help-title">孤城待援 · 帮助</h2>
      <button type="button" autofocus @click="dialog?.close()">关闭</button>
    </header>
    <section class="help-body" tabindex="0" aria-label="玩法与操作说明">
      <h3>这局要你决定什么</h3>
      <p>每周，你决定是否从 <strong>A 城</strong>调粮给 <strong>C 城守军</strong>。先看 C 城守军粮情，再看 A 城库存。</p>
      <p>能调粮时，选<strong>筹粮</strong>，按提示范围填入正整数，再选<strong>加入令笺</strong>。草稿还没送交，不扣粮。</p>
      <p>不发新令就选<strong>维持现状</strong>。两种选择都要先<strong>核对周令</strong>，再<strong>确认提交周令</strong>。确认后整份周令锁定，不能撤回。</p>

      <details>
        <summary>四周如何读粮情</summary>
        <p>按周查看<strong>正式周报</strong>。<strong>仓空</strong>只说明库存为零。守军本周<strong>实领</strong>少于<strong>需粮</strong>，才算<strong>欠付</strong>。</p>
        <p><strong>发运</strong>是粮食离开 A 城，<strong>到达</strong>是粮食进入 C 城。两者都不等于守军实领。</p>
        <p>发运和到达按周列出，不作逐单匹配。数量相同也不能认定是同一单。没有记录，不能推断何时到达。</p>
        <p>四周结束并封账后，选<strong>查看月报</strong>，回看各周记录和月末粮情。</p>
      </details>
      <details>
        <summary>操作与键盘</summary>
        <p>在<strong>地图</strong>或<strong>城池列表</strong>选城。按 <strong>Tab</strong> 移到下一项，按 <strong>Shift+Tab</strong> 回到上一项。</p>
        <p>地图获得焦点后，用 <strong>＋／－</strong> 或滚轮缩放，放大后可拖动或按方向键平移，<strong>0</strong> 复位。Z0 到 Z3 只改变倍率，不增加情报。按 <strong>F1</strong> 打开说明。</p>
        <p>在数量框里，用<strong>左右方向键</strong>移动光标。输入法选词时按 <strong>Enter</strong> 不入笺。选词结束后，在数量框按 <strong>Enter</strong> 只把有效数量加入令笺，不提交周令。</p>
        <p>按 <strong>Esc</strong> 关闭当前弹窗。焦点在令笺内时按 Esc 取消编辑，拖动地图时按 Esc 取消拖动。</p>
      </details>
      <details>
        <summary>冻结或失去联系</summary>
        <p><strong>冻结</strong>时只能查阅已发布的周报，不能改令或另开新局。第四周周报已发布，不等于本月已封账。</p>
        <p>失去联系时，先<strong>核对局势</strong>。若结果仍未知，只有还在原下令窗口且界面允许时，才能<strong>核对原请求</strong>并<strong>原样重试</strong>。窗口已变就查看正式记录，不要重发。</p>
      </details>
      <details>
        <summary>当前边界</summary>
        <p>这是<strong>单机教学局</strong>，共一个月、四座城。没有道路选线、人物、战术或联机入口。</p>
        <p>本局只保存在内存中。会话有效时，刷新页面会重读已发布的进度，但草稿会丢失。服务停止后，本局也会丢失。会话失效时，需要你确认才会另开新局。</p>
        <p>月结后，确认<strong>另开新局</strong>会替换旧局，无法返回。</p>
      </details>
    </section>
  </dialog>
</template>

<style scoped>
.game-help {
  width: min(620px, 94vw);
  max-height: 90svh;
  padding: 10px;
  overflow: hidden;
  overflow-wrap: anywhere;
  font-size: 16px;
  line-height: 1.75;
}
.game-help[open] { display: flex; flex-direction: column; }
header {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 12px 10px;
  border-bottom: 1px solid #a48c61;
}
h2 { font-size: clamp(20px, 5vw, 24px); }
h3, summary { color: #742d21; }
button { flex: none; }
button, summary { min-width: 44px; min-height: 44px; }
.help-body {
  min-height: 0;
  margin-top: 0;
  padding: 12px clamp(12px, 3vw, 20px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.help-body:focus-visible { outline-offset: -3px; }
p { margin: 6px 0 12px; }
details { border-top: 1px solid #a48c61; }
summary {
  padding-block: 8px;
  font-weight: bold;
  cursor: pointer;
}
</style>
