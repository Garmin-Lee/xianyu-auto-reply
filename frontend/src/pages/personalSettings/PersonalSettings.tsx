/** 个人设置页面（单管理员版）：基础设置与远程 URL 配置。 */
import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { PageLoading } from '@/components/common/Loading'
import { ConfirmModal } from '@/components/common/ConfirmModal'
import { PersonalBasicSettings } from './PersonalBasicSettings'
import { LocationRemoteSettingsCard } from './LocationRemoteSettingsCard'
import { TokenRemoteSettingsCard } from './TokenRemoteSettingsCard'
import { usePersonalSettingsData } from './usePersonalSettingsData'

export function PersonalSettings() {
  const settings = usePersonalSettingsData()
  const [activeTab, setActiveTab] = useState<'basic' | 'remote'>('basic')
  const [remoteOpened, setRemoteOpened] = useState(false)
  const {
    loading, loadSettings,
    secretKeyResetConfirmOpen, resettingSecretKey, handleResetSecretKey, setSecretKeyResetConfirmOpen,
  } = settings

  if (loading) {
    return <PageLoading />
  }

  return (
    <div className="space-y-4">
      <div className="page-header flex-between flex-wrap gap-4">
        <div>
          <h1 className="page-title">个人设置</h1>
          <p className="page-description">管理员账户与秘钥设置</p>
        </div>
        <button onClick={loadSettings} className="btn-ios-secondary">
          <RefreshCw className="w-4 h-4" />
          刷新
        </button>
      </div>

      <div className="flex gap-1 border-b border-slate-200 dark:border-slate-700">
        <button type="button" onClick={() => setActiveTab('basic')} className={`border-b-2 px-4 py-2 text-sm font-medium transition ${activeTab === 'basic' ? 'border-[rgb(var(--color-primary))] text-[rgb(var(--theme-primary-text))]' : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'}`}>
          基础设置
        </button>
        <button type="button" onClick={() => { setActiveTab('remote'); setRemoteOpened(true) }} className={`border-b-2 px-4 py-2 text-sm font-medium transition ${activeTab === 'remote' ? 'border-[rgb(var(--color-primary))] text-[rgb(var(--theme-primary-text))]' : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'}`}>
          远程URL配置
        </button>
      </div>

      <div className={activeTab === 'basic' ? 'space-y-4' : 'hidden'}>
        <PersonalBasicSettings settings={settings} />
      </div>
      {remoteOpened && (
        <div className={activeTab === 'remote' ? 'space-y-4' : 'hidden'}>
          <LocationRemoteSettingsCard />
          <TokenRemoteSettingsCard />
        </div>
      )}

      <ConfirmModal
        isOpen={secretKeyResetConfirmOpen}
        title="更换秘钥"
        message="确定要更换接口秘钥吗？更换后将生成新的32位秘钥，旧秘钥立即失效。"
        confirmText="确定更换"
        cancelText="取消"
        type="warning"
        loading={resettingSecretKey}
        onConfirm={handleResetSecretKey}
        onCancel={() => setSecretKeyResetConfirmOpen(false)}
      />
    </div>
  )
}
