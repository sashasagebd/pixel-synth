import type { DragEvent } from 'react'
import { ImportError, type SampleMeta, sampleLibrary } from './library'

/** Imports files one by one; returns the imported samples and messages for any that failed. */
export async function importFiles(files: Iterable<File>): Promise<{ added: SampleMeta[]; errors: string[] }> {
  const added: SampleMeta[] = []
  const errors: string[] = []
  for (const f of files) {
    try {
      added.push(await sampleLibrary.import(f))
    } catch (e) {
      errors.push(e instanceof ImportError ? e.message : `${f.name}: couldn't import (${String(e)}).`)
    }
  }
  return { added, errors }
}

export const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes('Files')
