import { nextTick, ref, type Ref } from 'vue'
import { t } from '../preferences'

function message(code:string) {
  const reasons:Record<string,string> = {
    PENDING_BINDINGS:t('现有页面仍需绑定布局。请在项目工作区复制绑定要求。','Bind existing views first. Copy instructions in Workspace.'),
    STALE_REVISION:t('项目已改变，请重新读取并审阅差异。','The project changed. Reload and review the changes.'),
    PARSE_ERROR:t('无法解析页面，请检查 Vue 文件语法。','Cannot parse this page. Check the Vue syntax.'),
    TARGET_ERROR:t('无法读取页面布局，请检查 Vue 语法和生成文件。','Could not read the layout. Check Vue syntax and generated files.'),
    CONFLICT:t('检测到冲突，请核对项目文件。','Conflict detected. Check project files.'),
    DEPENDENCY:t('编译依赖不可用，请确认本机工具已就绪。','Compiler dependencies unavailable. Check your local tools.'),
  }
  return reasons[code] ?? code
}

async function restoreFocus(button:HTMLElement) {
  await nextTick()
  if (button.isConnected && button.getClientRects().length) button.focus()
}

export function useStudioTask(changed:Ref<boolean>) {
  const busy = ref(false)
  const status = ref('')
  const failure = ref('')
  async function run<T>(action:()=>Promise<T>, returnOnCancel?:HTMLElement) {
    if (busy.value) return
    let cancelled=false
    busy.value = true
    failure.value = ''
    status.value = ''
    try { return await action() }
    catch (error) {
      const code = error instanceof Error ? error.message : String(error)
      if (code==='operation cancelled') {
        cancelled=true
        status.value=returnOnCancel && changed.value
          ? t('已取消，项目未修改。当前草稿仍保留，要同步请重新审阅差异。','Cancelled. Project unchanged. Your draft is still here. Review changes again to sync.')
          : t('已取消，项目未修改。','Cancelled. Project unchanged.')
        return
      }
      failure.value = message(code)
    } finally {
      busy.value = false
      if (cancelled && returnOnCancel) await restoreFocus(returnOnCancel)
    }
  }
  return {busy,status,failure,run}
}
