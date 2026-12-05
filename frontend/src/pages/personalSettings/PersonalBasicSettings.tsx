/** 个人设置基础内容（单管理员版）：账户、接口秘钥、对接卡密秘钥、重发货关键字、修改密码。 */
import { User, Plus, Key, Link2, Copy, RotateCcw, Save, Package } from 'lucide-react'
import { ButtonLoading } from '@/components/common/Loading'
import { PasswordInput } from '@/components/common/PasswordInput'
import type { usePersonalSettingsData } from './usePersonalSettingsData'

interface PersonalBasicSettingsProps {
  settings: ReturnType<typeof usePersonalSettingsData>
}

export function PersonalBasicSettings({ settings }: PersonalBasicSettingsProps) {
  const {
    user,
    secretKey,
    secretKeyLoading,
    resettingSecretKey,
    setSecretKeyResetConfirmOpen,
    cardSecretKey,
    setCardSecretKey,
    savingCardSecretKey,
    creatingCardSecretKey,
    redeliveryKeyword,
    setRedeliveryKeyword,
    savingRedeliveryKeyword,
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    changingPassword,
    handleCopySecretKey,
    handleSaveCardSecretKey,
    handleCreateCardSecretKey,
    handleSaveRedeliveryKeyword,
    handleChangePassword
  } = settings
  return (
    <>
      <div className="vben-card">
        <div className="vben-card-header">
          <h2 className="vben-card-title">
            <User className="w-4 h-4" />
            账户信息
          </h2>
        </div>
        <div className="vben-card-body space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="input-label">用户名</label>
              <input
                type="text"
                value={user?.username || ''}
                disabled
                className="input-ios bg-gray-50 dark:bg-gray-800 cursor-not-allowed"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 秘钥 */}
      <div className="vben-card">
        <div className="vben-card-header">
          <h2 className="vben-card-title">
            <Link2 className="w-4 h-4" />
            秘钥
          </h2>
        </div>
        <div className="vben-card-body space-y-4">
          {/* 接口秘钥 */}
          <div>
            <label className="input-label">接口秘钥</label>
            <p className="text-xs text-gray-500 mb-2">32位随机字符，用于外部接口（公开查询、服务状态与重启等）的身份校验。请妥善保管，可随时更换。</p>
            <div className="flex items-center gap-3 flex-wrap">
              {secretKeyLoading ? (
                <div className="text-sm text-gray-400">加载中...</div>
              ) : (
                <div className="flex items-center px-4 py-2.5 bg-gray-50 dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 font-mono text-sm tracking-wider font-semibold text-gray-900 dark:text-white break-all select-all">
                  {secretKey || '-'}
                </div>
              )}
              <button
                onClick={handleCopySecretKey}
                disabled={!secretKey}
                className="btn-ios-secondary text-sm"
                title="复制秘钥"
              >
                <Copy className="w-4 h-4" />
                复制
              </button>
              <button
                onClick={() => setSecretKeyResetConfirmOpen(true)}
                disabled={resettingSecretKey}
                className="btn-ios-secondary text-sm text-amber-600 dark:text-amber-400"
                title="更换秘钥"
              >
                <RotateCcw className={`w-4 h-4 ${resettingSecretKey ? 'animate-spin' : ''}`} />
                更换
              </button>
            </div>
          </div>

          {/* 对接卡密秘钥设置 */}
          <div>
            <label className="input-label">对接卡密秘钥</label>
            <p className="text-xs text-gray-500 mb-2">用于「分销卡券」页面对接上游卡券系统的鉴权秘钥，请妥善保管。修改后点击「保存」生效。</p>
            <p className="text-xs text-gray-500 mb-2">秘钥资金流水和余额充值，请进入 <a className="text-xs text-blue-600 dark:text-blue-400 mb-2" href="http://agent.zhinianboke.com" target='_BLANK'>agent.zhinianboke.com</a> 中进行操作。</p>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="relative min-w-0 flex-1">
                <PasswordInput
                  value={cardSecretKey}
                  onChange={setCardSecretKey}
                  placeholder="请输入对接卡密秘钥"
                  showLabel="显示秘钥"
                  hideLabel="隐藏秘钥"
                />
              </div>
              <button
                onClick={handleCreateCardSecretKey}
                disabled={creatingCardSecretKey || !!cardSecretKey.trim()}
                className="btn-ios-secondary text-sm"
                title={cardSecretKey.trim() ? '秘钥已存在，如需重新创建请联系管理员重置' : '一键创建对接卡密秘钥'}
              >
                {creatingCardSecretKey ? <ButtonLoading /> : <Plus className="w-4 h-4" />}
                创建
              </button>
              <button
                onClick={handleSaveCardSecretKey}
                disabled={savingCardSecretKey}
                className="btn-ios-primary text-sm"
                title="保存对接卡密秘钥"
              >
                {savingCardSecretKey ? <ButtonLoading /> : <Save className="w-4 h-4" />}
                保存
              </button>
            </div>
          </div>

        </div>
      </div>

      {/* 重发货触发关键字 */}
      <div className="vben-card">
        <div className="vben-card-header">
          <h2 className="vben-card-title">
            <Package className="w-4 h-4" />
            重发货触发关键字
          </h2>
        </div>
        <div className="vben-card-body space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            设置后，在闲鱼聊天中自己发送「关键字+订单号」即可触发自动重新发货。例如关键字为「重新触发」，发送「4502144774044041438重新触发」将提取订单号并自动发货。
            <br />
            <span className="text-amber-500 dark:text-amber-400">注意：关键字不包含前后空格；如果订单不在数据库中，系统会自动根据订单号获取订单信息后再发货。</span>
          </p>
          <div className="input-group">
            <label className="input-label">触发关键字</label>
            <input
              type="text"
              value={redeliveryKeyword}
              onChange={(e) => setRedeliveryKeyword(e.target.value)}
              placeholder="例如：重新触发"
              className="input-ios"
            />
            <p className="text-xs text-gray-400 mt-1">保存时会自动去除前后空格；留空则关闭此功能</p>
          </div>
          <button
            onClick={handleSaveRedeliveryKeyword}
            disabled={savingRedeliveryKeyword}
            className="btn-ios-primary"
          >
            {savingRedeliveryKeyword ? <ButtonLoading /> : <Save className="w-4 h-4" />}
            保存
          </button>
        </div>
      </div>

      {/* 修改密码 */}
      <div className="vben-card">
        <div className="vben-card-header">
          <h2 className="vben-card-title">
            <Key className="w-4 h-4" />
            修改密码
          </h2>
        </div>
        <div className="vben-card-body space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="input-group">
              <label className="input-label">当前密码</label>
              <PasswordInput
                value={currentPassword}
                onChange={setCurrentPassword}
                placeholder="请输入当前密码"
              />
            </div>
            <div />
            <div className="input-group">
              <label className="input-label">新密码</label>
              <PasswordInput
                value={newPassword}
                onChange={setNewPassword}
                placeholder="请输入新密码（至少6位）"
              />
            </div>
            <div className="input-group">
              <label className="input-label">确认新密码</label>
              <PasswordInput
                value={confirmPassword}
                onChange={setConfirmPassword}
                placeholder="请再次输入新密码"
              />
            </div>
          </div>
          <button
            onClick={handleChangePassword}
            disabled={changingPassword}
            className="btn-ios-primary"
          >
            {changingPassword ? <ButtonLoading /> : <Key className="w-4 h-4" />}
            修改密码
          </button>
        </div>
      </div>

    </>
  )
}
