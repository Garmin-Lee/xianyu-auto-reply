/** 界面与文案设置 Tab（主题色固定为 #FFE60F，不再提供主题色 / 字体 / 底部 HTML 设置）。 */
import type {
  DisclaimerSettings,
  LoginBrandingSettings,
} from '@/types'
import { DisclaimerSettingsCard } from './DisclaimerSettingsCard'
import { LoginBrandingSettingsCard } from './LoginBrandingSettingsCard'

interface AppearanceSettingsTabProps {
  loginBrandingSettings: LoginBrandingSettings
  disclaimerSettings: DisclaimerSettings
  loginBrandingSaving: boolean
  disclaimerSaving: boolean
  onLoginBrandingChange: (key: keyof LoginBrandingSettings, value: string) => void
  onLoginBrandingSave: () => void
  onDisclaimerChange: (key: keyof DisclaimerSettings, value: string) => void
  onDisclaimerSave: () => void
}

export function AppearanceSettingsTab(props: AppearanceSettingsTabProps) {
  return (
    <div className="space-y-4">
      <LoginBrandingSettingsCard settings={props.loginBrandingSettings} saving={props.loginBrandingSaving} onChange={props.onLoginBrandingChange} onSave={props.onLoginBrandingSave} />
      <DisclaimerSettingsCard settings={props.disclaimerSettings} saving={props.disclaimerSaving} onChange={props.onDisclaimerChange} onSave={props.onDisclaimerSave} />
    </div>
  )
}
