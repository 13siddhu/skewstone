import { archiveEmbed } from '../../../services/site'
import { defineApi, param, requireActor } from '../../../utils/api'

export default defineApi((event, ctx) => archiveEmbed(ctx, requireActor(event), param(event, 'id')))
