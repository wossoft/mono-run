import { XMLParser } from 'fast-xml-parser';
import type { ServiceKind } from '../../core';
import { readText } from '../manifest-index';

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: false,
  isArray: (name) =>
    ['PropertyGroup', 'ItemGroup', 'PackageReference', 'Reference', 'Sdk'].includes(name),
});

export async function parseCsproj(file: string) {
  const xml = await readText(file);
  if (!xml) return;
  const project = parser.parse(xml)?.Project;
  if (!project) return;
  for (const group of project.ItemGroup ?? []) {
    for (const ref of [...(group.PackageReference ?? []), ...(group.Reference ?? [])]) {
      if (
        /^(?:Microsoft\.NET\.Test\.Sdk|xunit|NUnit|MSTest|Microsoft\.VisualStudio\.TestPlatform\.TestFramework)(?:[.,/]|$)/i.test(
          ref['@_Include'] ?? ref['@_Update'] ?? '',
        )
      )
        return;
    }
  }
  const frameworks = new Set<string>();
  let executable = false;
  for (const group of project.PropertyGroup ?? []) {
    if (/^true$/i.test(group.IsTestProject)) return;
    if (/^library$/i.test(group.OutputType)) return;
    if (/^exe$/i.test(group.OutputType)) executable = true;
    for (const tfm of [group.TargetFramework, group.TargetFrameworks]) {
      if (typeof tfm === 'string')
        for (const name of tfm.split(';')) {
          if (name.trim() && !name.includes('$(')) frameworks.add(name.trim());
        }
    }
  }
  const sdk = project['@_Sdk'] ?? project.Sdk?.[0]?.['@_Name'];
  let kind: ServiceKind;
  if (/^Microsoft\.NET\.Sdk\.Web(?:\/|$)/i.test(sdk)) kind = 'web';
  else if (/^Microsoft\.NET\.Sdk\.Worker(?:\/|$)/i.test(sdk)) kind = 'worker';
  else if (executable) kind = 'application';
  else return;
  return { kind, frameworks: [...frameworks] };
}
