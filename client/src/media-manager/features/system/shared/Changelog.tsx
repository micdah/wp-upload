import { List } from '@mantine/core'
import type { ChangelogEntry } from '../../../../../../shared/library-api'
import classes from './Shared.module.css'

/** The bundled plugin's changes since the installed version, newest first. */
export function Changelog({ entries }: { entries: readonly ChangelogEntry[] }) {
  return (
    <div className={classes.changelog} data-mm-changelog=''>
      {entries.map((entry) => (
        <div key={entry.version}>
          <p className={classes.changelogVersion}>
            {entry.version}
            <span className={classes.changelogDate}> · {entry.date}</span>
          </p>
          <List size='xs' className={classes.changelogList}>
            {entry.changes.map((change) => (
              <List.Item key={change}>{change}</List.Item>
            ))}
          </List>
        </div>
      ))}
    </div>
  )
}
