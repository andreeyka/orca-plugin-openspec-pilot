import { startPanel } from './main'
import { createTranslator } from '../shared/i18n/index'

const root = document.getElementById('pilot')
const notice = document.getElementById('notice')
if (root && notice) {
  void startPanel(orca, root, notice)
    .then(dispose => {
      window.addEventListener('pagehide', dispose, { once: true })
    })
    .catch(error => {
      root.textContent = createTranslator(orca.locale)('panel.error')
      console.error(error)
    })
}
