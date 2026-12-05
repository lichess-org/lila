package lila.msg

import lila.core.LightUser
import lila.core.relation.Relations
import lila.core.user.KidMode
import lila.core.security.IsProxy

case class MsgConvo(
    contact: LightUser,
    msgs: List[Msg],
    relations: Relations,
    postable: Boolean,
    contactDetailsForMods: Option[ContactDetailsForMods]
)

case class ModMsgConvo(
    contact: User,
    msgs: List[Msg],
    relations: Relations,
    truncated: Boolean
)

case class ContactDetailsForMods(kid: KidMode, openInbox: Boolean)

case class MsgCtx(contacts: Contacts, newThread: Boolean, hasDestBearer: Boolean, apiProxy: Option[IsProxy]):
  export contacts.*
